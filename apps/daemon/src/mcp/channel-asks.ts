import type { VideoPicker } from '@metro-labs/core/approval-fields';
import { ApiError } from '@metro-labs/http/api-error';
import { sameCall, speechTarget, type CallRoute, type CallSource } from '@metro-labs/core/call';
import { approvalId } from '@metro-labs/core/ids';
import { errMsg, log } from '@metro-labs/core/log';
import { str } from '@metro-labs/core/str';
import type { ToolResult } from '@metro-labs/core/stations/types';
import { argsDigest } from '@metro-labs/http/args-digest';
import { APPROVAL_ID_RE, TOO_MANY_PENDING } from '@metro-labs/http/approval-rules';
import { AskLedger, type Ask, type AskAnswer, type AskedCall, type Spent, type VideoChoice } from '../approvals/ledger.js';
import { cancelPrompt, holdPrompt, isPromptHeld, type Behavior, type SettledVia } from '../approvals/pending.js';
import { PREVIEW_MAX, previewText } from '../approvals/preview.js';
import { onPoliciesChanged, policyFor, type PolicyTarget } from '../policy/policy.js';
import { sharedCalls } from '../voice/shared.js';
import { errResult } from './ctx.js';
import { approvalLinkOf } from '../approvals/link.js';
import { canTellAgent, ownerPromptLine, tellAgent } from './owner-route.js';
import { approvalNotice } from './permission-prompt.js';
import { chatTeller, metroSend } from './permission-relay.js';
import { allowedAgents, currentIdentity } from './request-identity.js';
import { toolGroupOf } from './tool-catalog.js';

const CALL_ENDED = 'The call or its authorized source has ended or changed. Nothing was spoken.';

const owner = {};
const ledger = new AskLedger();

const nameOf = (ask: AskedCall): string => `${ask.station} (${ask.tool})`;

const repeat = (ask: Ask): string => `${ask.tool} again with the same arguments and approval: "${ask.id}"`;

const SPENT: Record<Spent, string> = {
  unknown: 'is not known here, perhaps because Metro restarted since it was asked.',
  other: 'was given for another call (another tool, channel or arguments), so it does not cover this one.',
  late: 'was answered more than 10 minutes ago, so it no longer counts.',
  expired: 'expired: the owner did not answer within 24 hours.',
  withdrawn: 'was withdrawn before it was used.',
  used: 'was already used, and an approval works once.',
};

const postedText = (line: string | undefined): string =>
  line === undefined
    ? ' No chat got that link: give it to the person who asked for this, if anyone did.'
    : ` Metro posted that link in the chat ${line}: do not post it there again, and send no message only to say it waits. Give it only to someone outside that chat.`;

const toldText = (ask: Ask, chat: boolean): string =>
  !chat && ask.quiet !== true && canTellAgent(ask.line) ? `Keep working: metro tells you the answer. Once approved, call ${repeat(ask)}.` : `Metro cannot tell you the answer right now: to see it, call ${repeat(ask)}.`;

function waitingText(ask: Ask, note: string, before: boolean, chat: boolean): string {
  if (ask.tool === 'generate_video') return `needs_approval: ${note}${approvalLinkOf(ask.id)}. Wait for the person to approve in this chat, then call ${repeat(ask)} once.`;
  const posted = postedText(ask.line);
  const told = toldText(ask, chat);
  return `Needs the owner's approval for ${nameOf(ask)}. ${note}It waits on metro.box${before ? ' and nobody has answered yet' : ''}, approval id "${ask.id}": ${approvalLinkOf(ask.id)}${posted} ${told}`;
}

const approvedText = (ask: Ask, note: string): string =>
  `Already approved by the owner for ${nameOf(ask)}, approval id "${ask.id}". ${note}Nothing ran yet: call ${repeat(ask)} (once, within 10 minutes of the answer).`;

const NOTICE: Record<AskAnswer, (ask: Ask) => string> = {
  allow: (ask) => `Approved: ${ask.tool} on ${ask.station} (${ask.id}). Call ${repeat(ask)}.`,
  deny: (ask) => `Denied: ${ask.tool} on ${ask.station} (${ask.id}).`,
  expired: (ask) => `Expired: ${ask.tool} on ${ask.station} (${ask.id}). The owner did not answer within 24 hours, so it counts as denied.`,
};

function settled(id: string, behavior: Behavior, via: SettledVia): Promise<void> {
  const answer = via === 'expiry' ? 'expired' : behavior;
  const ask = via === 'cancel' ? undefined : ledger.settle(id, answer, Date.now());
  if (ask !== undefined && ask.quiet !== true) tellAgent(NOTICE[answer](ask), ask.line);
  return Promise.resolve();
}

function freshId(): string {
  for (;;) {
    const id = approvalId();
    if (!ledger.has(id) && !isPromptHeld(id)) return id;
  }
}

interface VideoUpdate {
  choice: VideoChoice;
  picker: VideoPicker;
  args: Record<string, unknown>;
}

export interface VideoOffer extends VideoUpdate {
  change: (model: string) => Promise<VideoUpdate>;
}

const digestOf = (args: Record<string, unknown>, video?: VideoChoice): string => video === undefined ? argsDigest(args) : argsDigest({ args, source: video.source });

function switcher(ask: Ask, offer: VideoOffer) {
  return async (model: string) => {
    const { args, choice, picker } = await offer.change(model);
    const preview = previewText(args);
    if (preview.length > PREVIEW_MAX) throw new ApiError('The video options are too large to show.', 400);
    const digest = digestOf(args, choice);
    return { preview, video: picker, apply: () => {
      ask.digest = digest;
      ask.video = choice;
    } };
  };
}

function holdAsk(ask: Ask, preview: string, chat: readonly string[] | null, video?: VideoOffer): void {
  const { id, line } = ask;
  if (video !== undefined) ask.video = video.choice;
  holdPrompt({
    requestId: id, tool: `mcp__metro__${ask.tool}`, description: '', preview, line, at: Date.now(), origin: 'channel',
    ...(chat === null ? {} : { audience: chat }), ...(video === undefined ? {} : { video: video.picker, audienceFixed: true }),
  }, owner, (behavior, via) => settled(id, behavior, via), chatTeller(line), video === undefined ? undefined : switcher(ask, video));
}

function open(call: AskedCall, args: Record<string, unknown>, bound: CallSource | undefined, chat: readonly string[] | null, video?: VideoOffer): Ask | string {
  const preview = previewText(args);
  if (preview.length > PREVIEW_MAX)
    return `Its arguments are too large to show the owner (${String(preview.length)} characters, ${String(PREVIEW_MAX)} at most), so nothing was asked: make the call smaller.`;
  const id = freshId();
  const line = chat !== null ? undefined : ownerPromptLine(id, bound?.route.line);
  const ask = ledger.ask(id, call, { line, call: bound, quiet: chat !== null });
  if (ask === undefined) return TOO_MANY_PENDING;
  holdAsk(ask, preview, chat, video);
  log.info({ id, tool: call.tool, station: call.station, inChat: line !== undefined, fromChat: chat !== null, people: chat?.length ?? null }, 'approvals: a channel call waits for the owner');
  if (line !== undefined)
    metroSend(line, approvalNotice(id, { tool: call.tool, place: call.station })).catch((err: unknown) => {
      log.warn({ id, err: errMsg(err) }, 'approvals: the approval link could not be posted in chat, it waits on metro.box');
    });
  return ask;
}

function asking(call: AskedCall, args: Record<string, unknown>, bound: CallSource | undefined, note: string, chat: readonly string[] | null, video?: VideoOffer): string {
  const held = ledger.standing(call, Date.now());
  if (held?.state === 'allow') return approvedText(held, note);
  const asked = held ?? open(call, args, bound, chat, video);
  return typeof asked === 'string' ? `Needs the owner's approval for ${nameOf(call)}. ${note}${asked}` : waitingText(asked, note, held !== undefined, chat !== null);
}

function boundCall(tool: string, args: Record<string, unknown>): CallSource | null | undefined {
  if (tool !== 'send' || args.speech === undefined) return undefined;
  const target = speechTarget(args.speech);
  return target === null ? null : sharedCalls.source(str(args.line), target, allowedAgents(currentIdentity()));
}

type Presented = 'run' | { refusal: string } | { note: string };

function presented(approval: unknown, call: AskedCall): Presented {
  const id = str(approval);
  if (id === '') return { note: '' };
  if (!APPROVAL_ID_RE.test(id)) return { note: 'The approval given is not an approval id (5 letters). ' };
  const now = Date.now();
  const verdict = ledger.judge(id, call, now);
  if (verdict.kind === 'ready' && ledger.use(verdict.ask, now)) return 'run';
  if (verdict.kind === 'denied') return { refusal: `Denied by the owner for ${nameOf(call)}, approval "${id}". Do not repeat it.` };
  return { note: verdict.kind === 'spent' ? `Approval "${id}" ${SPENT[verdict.why]} ` : '' };
}

const askerOf = (chat: readonly string[] | null): { asker?: string } => (chat === null ? {} : { asker: `chat:${[...chat].sort().join(',')}` });

export function videoChoice(account: string, users: readonly string[], source: string, approval: unknown): VideoChoice | undefined {
  return ledger.videoChoice(str(approval), source, account, currentIdentity()?.agentId ?? '', askerOf(users).asker);
}

export function askOwner(tool: string, target: PolicyTarget, args: Record<string, unknown>, approval?: unknown, chat: readonly string[] | null = null, video?: VideoOffer): ToolResult | undefined {
  const bound = boundCall(tool, args);
  if (bound === null) return errResult(CALL_ENDED);
  const call: AskedCall = { tool, digest: digestOf(args, video?.choice), station: target.station, account: target.account, agent: currentIdentity()?.agentId ?? '', ...askerOf(chat) };
  const answer = presented(approval, call);
  if (answer !== 'run') return errResult('refusal' in answer ? answer.refusal : asking(call, args, bound, answer.note, chat, video));
  log.info({ id: str(approval), tool, station: target.station }, 'approvals: an approved channel call runs');
  return undefined;
}

function withdraw(ask: Ask, why: string): void {
  if (!ledger.withdraw(ask)) return;
  cancelPrompt(ask.id, owner);
  log.info({ id: ask.id, tool: ask.tool, station: ask.station, why }, 'approvals: a channel approval was withdrawn');
}

export function revokeCallAsks(route: CallRoute): void {
  for (const ask of ledger.live()) if (ask.call !== undefined && sameCall(ask.call.route, route)) withdraw(ask, 'its voice call ended');
}

onPoliciesChanged(() => {
  for (const ask of ledger.live()) {
    if (ask.tool === 'generate_video') continue;
    if (policyFor({ kind: 'channel', station: ask.station, account: ask.account }, { name: ask.tool, group: toolGroupOf(ask.tool) }) === 'ask') continue;
    const waiting = ask.state === 'pending';
    withdraw(ask, 'its rule no longer asks');
    if (waiting && ask.quiet !== true) tellAgent(`Withdrawn: ${ask.tool} on ${ask.station} (${ask.id}). The owner changed the rule. Call ${ask.tool} again, without the approval, to see what applies now.`, ask.line);
  }
});

export function forgetChannelAsks(): void {
  ledger.clear();
}
