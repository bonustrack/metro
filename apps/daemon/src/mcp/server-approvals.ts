import { errMsg, log } from '@metro-labs/core/log';
import { keyAsker } from '@metro-labs/core/approval-fields';
import { approvalIdsOf, type McpApproval, type McpDecision } from '@metro-labs/http/mcp-server-protocol';
import { APPROVAL_USE_MS } from '@metro-labs/http/approval-rules';
import { followAudience, holdPrompt, isPromptHeld, openAudience, promptAudience, widenAudience, type Behavior, type PendingPrompt } from '../approvals/pending.js';
import { capSize } from '../channels/pending.js';
import { announcedLine, noteAnnounced } from '../mcp-server/announced.js';
import { askedByChat, chatCallAnswered, sessionCallAnswered } from '../mcp-server/chat-marks.js';
import type { AnswerOutcome } from '../mcp-server/link.js';
import { ownerPromptLine, tellAgent } from './owner-route.js';
import { serverNotice } from './permission-prompt.js';
import { chatTeller, postAsk } from './permission-relay.js';

const RECENT_MAX = 1_000;

const owner = {};
const recent = new Map<string, number>();

function remember(id: string, now = Date.now()): void {
  for (const [seen, at] of recent) if (now - at >= APPROVAL_USE_MS) recent.delete(seen);
  recent.set(id, now);
  capSize(recent, RECENT_MAX);
}

const answeredRecently = (id: string, now = Date.now()): boolean => now - (recent.get(id) ?? -Infinity) < APPROVAL_USE_MS;

const noticeText = (tool: string, id: string, behavior: Behavior): string =>
  behavior === 'allow' ? `Approved: ${tool} (${id}). Call tool_call again with the same arguments and approval: "${id}".` : `Denied: ${tool} (${id}).`;

const askerOf = (approval: McpApproval): { requestedBy?: string } => (approval.origin === 'key' ? { requestedBy: keyAsker(approval.keyLabel) } : {});

interface Place {
  line: string | undefined;
  announced: string | undefined;
}

type Asker = 'session' | 'key' | 'chat';

const chatAskers = (approval: McpApproval): string[] | null => (approval.origin === 'key' ? null : askedByChat(approval));

const askerKind = (approval: McpApproval, chat: string[] | null): Asker => (approval.origin === 'key' ? 'key' : chat !== null ? 'chat' : 'session');

function placeOf(approval: McpApproval, asker: Asker): Place {
  if (asker !== 'session') return { line: undefined, announced: undefined };
  const announced = announcedLine(approval.id);
  return { line: announced ?? ownerPromptLine(approval.id), announced };
}

const requestedAt = (at: number, now = Date.now()): number => (Number.isFinite(at) && at > 0 ? Math.min(at, now) : now);

interface Held {
  id: string;
  tool: string;
  line: string | undefined;
  asker: Asker;
  answer: (decision: McpDecision) => Promise<AnswerOutcome>;
}

async function deliver(held: Held, behavior: Behavior): Promise<void> {
  const outcome = await held.answer(behavior);
  if (outcome !== 'acknowledged') {
    log.info({ id: held.id, outcome }, 'mcp-server: the answer was not taken, so the agent is not told');
    return;
  }
  if (held.asker !== 'session') {
    log.info({ id: held.id, asker: held.asker }, 'mcp-server: the call did not come from this agent\'s session, so the session is not told');
    return;
  }
  tellAgent(noticeText(held.tool, held.id, behavior), held.line);
}

function sender(held: Held): (behavior: Behavior) => Promise<void> {
  return (behavior) => {
    remember(held.id);
    deliver(held, behavior).catch((err: unknown) => {
      log.warn({ id: held.id, err: errMsg(err) }, 'mcp-server: the answer could not be delivered');
    });
    return Promise.resolve();
  };
}

function announce(approval: McpApproval, line: string): void {
  const { id } = approval;
  postAsk(line, id, approval.tool, serverNotice(approval)).then(() => {
    noteAnnounced(id, line);
  }).catch((err: unknown) => {
    log.warn({ id, err: errMsg(err) }, 'mcp-server: the approval prompt could not be posted');
  });
}

export interface ChatFlight {
  marks: string[];
  users: string[];
}

export function connectorCallAnswered(result: unknown, chat: ChatFlight | null): void {
  const ids = approvalIdsOf(result);
  if (chat === null) {
    sessionCallAnswered(ids ?? []);
    for (const id of ids ?? []) openAudience(id);
    return;
  }
  const own = (ids ?? []).filter((id) => !isPromptHeld(id) || promptAudience(id) !== undefined);
  chatCallAnswered(chat.marks, chat.users, ids === null ? null : own);
  for (const id of own) widenAudience(id, chat.users);
}

function audienceOf(approval: McpApproval, chat: string[] | null): Pick<PendingPrompt, 'audience' | 'audienceFixed'> {
  const given = approval.audience;
  if (given === undefined) return chat === null ? {} : { audience: chat };
  if (chat !== null) return { audience: given === null ? chat : chat.filter((user) => given.includes(user)), audienceFixed: true };
  return given === null ? { audienceFixed: true } : { audience: given, audienceFixed: true };
}

function heldBefore(approval: McpApproval): boolean {
  if (!isPromptHeld(approval.id)) return answeredRecently(approval.id);
  if (approval.audience !== undefined) followAudience(approval.id, owner, approval.audience);
  return true;
}

const peopleOf = (approval: McpApproval, chat: string[] | null): { people: number | null; audience: 'box' | 'server' } => ({ people: chat?.length ?? null, audience: approval.audience === undefined ? 'box' : 'server' });

export function holdServerApproval(approval: McpApproval, answer: Held['answer']): boolean {
  if (heldBefore(approval)) return false;
  const tool = `${approval.connector}.${approval.tool}`;
  const chat = chatAskers(approval);
  const asker = askerKind(approval, chat);
  const { line, announced } = placeOf(approval, asker);
  const held: Held = { id: approval.id, tool, line, asker, answer };
  holdPrompt(
    { requestId: approval.id, tool, description: approval.connectorName ?? approval.connector, preview: approval.preview, line, at: requestedAt(approval.requestedAt), origin: 'mcp-server', ...askerOf(approval), ...audienceOf(approval, chat) },
    owner,
    sender(held),
    chatTeller(approval.id, line),
  );
  log.info({ id: approval.id, tool, origin: approval.origin ?? null, asker, ...peopleOf(approval, chat), inChat: line !== undefined, announced: announced !== undefined }, asker === 'session' ? 'mcp-server: an approval is waiting for the owner' : 'mcp-server: an approval asked outside the agent session waits on metro.box only, never in a chat');
  if (line !== undefined && announced === undefined) announce(approval, line);
  return true;
}

export function forgetServerApprovals(): void {
  recent.clear();
}
