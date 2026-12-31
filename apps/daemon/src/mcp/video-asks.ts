import type { VideoPicker } from '@metro-labs/core/approval-fields';
import { approvalId } from '@metro-labs/core/ids';
import { log } from '@metro-labs/core/log';
import { str } from '@metro-labs/core/str';
import type { ToolResult } from '@metro-labs/core/tool';
import { ApiError } from '@metro-labs/http/api-error';
import { APPROVAL_ID_RE, TOO_MANY_PENDING } from '@metro-labs/http/approval-rules';
import { argsDigest } from '@metro-labs/http/args-digest';
import { AskLedger, type Ask, type AskedCall, type Spent, type VideoChoice } from '../approvals/ledger.js';
import { approvalLinkOf } from '../approvals/link.js';
import { holdPrompt, isPromptHeld, type Behavior, type SettledVia } from '../approvals/pending.js';
import { PREVIEW_MAX } from '../approvals/preview.js';
import { errResult } from './ctx.js';
import { currentIdentity } from './request-identity.js';

const TOOL = 'generate_video';
const NAME = `OpenRouter (${TOOL})`;

const owner = {};
const ledger = new AskLedger();

const repeat = (ask: Ask): string => `${TOOL} again with the same arguments and approval: "${ask.id}"`;

const SPENT: Record<Spent, string> = {
  unknown: 'is not known here, perhaps because Metro restarted since it was asked.',
  other: 'was given for another chat or other arguments, so it does not cover this one.',
  late: 'was answered more than 10 minutes ago, so it no longer counts.',
  expired: 'expired: the owner did not answer within 24 hours.',
  used: 'was already used, and an approval works once.',
};

const waitingText = (ask: Ask, note: string): string =>
  `needs_approval: ${note}${approvalLinkOf(ask.id)}. Wait for the person to approve in this chat, then call ${repeat(ask)} once.`;

const approvedText = (ask: Ask, note: string): string =>
  `Already approved by the owner for ${NAME}, approval id "${ask.id}". ${note}Nothing ran yet: call ${repeat(ask)} (once, within 10 minutes of the answer).`;

function settled(id: string, behavior: Behavior, via: SettledVia): Promise<void> {
  if (via !== 'cancel') ledger.settle(id, via === 'expiry' ? 'expired' : behavior, Date.now());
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

const digestOf = (args: Record<string, unknown>, video: VideoChoice): string => argsDigest({ args, source: video.source });

function switcher(ask: Ask, offer: VideoOffer) {
  return async (model: string) => {
    const { args, choice, picker } = await offer.change(model);
    const preview = JSON.stringify(args);
    if (preview.length > PREVIEW_MAX) throw new ApiError('The video options are too large to show.', 400);
    const digest = digestOf(args, choice);
    return { preview, video: picker, apply: () => {
      ask.digest = digest;
      ask.video = choice;
    } };
  };
}

function open(call: AskedCall, users: readonly string[], offer: VideoOffer): Ask | string {
  const preview = JSON.stringify(offer.args);
  if (preview.length > PREVIEW_MAX)
    return `Its arguments are too large to show the owner (${String(preview.length)} characters, ${String(PREVIEW_MAX)} at most), so nothing was asked: make the call smaller.`;
  const id = freshId();
  const ask = ledger.ask(id, call, offer.choice);
  if (ask === undefined) return TOO_MANY_PENDING;
  holdPrompt({
    requestId: id, tool: `mcp__metro__${TOOL}`, description: '', preview, line: undefined, at: Date.now(), origin: 'video',
    audience: users, audienceFixed: true, video: offer.picker,
  }, owner, (behavior, via) => settled(id, behavior, via), undefined, switcher(ask, offer));
  log.info({ id, people: users.length }, 'approvals: a video waits for the person who asked');
  return ask;
}

function asking(call: AskedCall, users: readonly string[], offer: VideoOffer, note: string): string {
  const held = ledger.standing(call, Date.now());
  if (held?.state === 'allow') return approvedText(held, note);
  const asked = held ?? open(call, users, offer);
  return typeof asked === 'string' ? `Needs the owner's approval for ${NAME}. ${note}${asked}` : waitingText(asked, note);
}

type Presented = 'run' | { refusal: string } | { note: string };

function presented(approval: unknown, call: AskedCall): Presented {
  const id = str(approval);
  if (id === '') return { note: '' };
  if (!APPROVAL_ID_RE.test(id)) return { note: 'The approval given is not an approval id (5 letters). ' };
  const now = Date.now();
  const verdict = ledger.judge(id, call, now);
  if (verdict.kind === 'ready' && ledger.use(verdict.ask, now)) return 'run';
  if (verdict.kind === 'denied') return { refusal: `Denied by the owner for ${NAME}, approval "${id}". Do not repeat it.` };
  return { note: verdict.kind === 'spent' ? `Approval "${id}" ${SPENT[verdict.why]} ` : '' };
}

const callerOf = (chat: string, users: readonly string[]): Omit<AskedCall, 'digest'> =>
  ({ chat, agent: currentIdentity()?.agentId ?? '', asker: [...users].sort().join(',') });

export const videoChoice = (chat: string, users: readonly string[], source: string, approval: unknown): VideoChoice | undefined =>
  ledger.videoChoice(str(approval), source, callerOf(chat, users));

export function askVideo(chat: string, users: readonly string[], offer: VideoOffer, approval: unknown): ToolResult | undefined {
  const call = { ...callerOf(chat, users), digest: digestOf(offer.args, offer.choice) };
  const answer = presented(approval, call);
  if (answer !== 'run') return errResult('refusal' in answer ? answer.refusal : asking(call, users, offer, answer.note));
  log.info({ id: str(approval) }, 'approvals: an approved video runs');
  return undefined;
}

export function forgetVideoAsks(): void {
  ledger.clear();
}
