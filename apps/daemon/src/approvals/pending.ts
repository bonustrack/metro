import type { VideoPicker } from '@metro-labs/core/approval-fields';
import { ApiError } from '@metro-labs/http/api-error';
import { errMsg, log } from '@metro-labs/core/log';
import { sameCall, type CallRoute, type CallSource } from '@metro-labs/core/call';
import { APPROVAL_TTL_MS } from '@metro-labs/http/approval-rules';
import { previewMatches } from './preview.js';

export type Behavior = 'allow' | 'deny';

export type AnsweredVia = 'page' | 'expiry';

export type SettledVia = AnsweredVia | 'cancel';

export interface PendingPrompt {
  requestId: string;
  tool: string;
  description: string;
  preview: string;
  line: string | undefined;
  at: number;
  call?: CallSource;
  origin?: 'mcp-server' | 'channel';
  requestedBy?: string;
  audience?: readonly string[];
  audienceFixed?: true;
  video?: VideoPicker;
}

export type SendAnswer = (behavior: Behavior, via: SettledVia) => Promise<void>;

type ChangeVideo = (model: string) => Promise<{ preview: string; video: VideoPicker; apply: () => void }>;

interface Held extends PendingPrompt {
  changeVideo: ChangeVideo | undefined;
  changing?: boolean;
  owner: object;
  send: SendAnswer;
  tell: ((text: string) => Promise<void>) | undefined;
  joined?: readonly string[];
}

const ANSWERED = {
  claude: 'approvals: a Claude Code permission prompt answered',
  'mcp-server': 'approvals: an mcp.metro.box approval answered',
  channel: 'approvals: a channel approval answered',
} as const;

const PENDING_MAX = 500;
const SWEEP_MS = 60_000;

const held = new Map<string, Held>();

const shown = ({ requestId, tool, description, preview, line, at, requestedBy, video }: Held): PendingPrompt => ({
  requestId,
  tool,
  description,
  preview,
  line,
  at,
  ...(requestedBy === undefined ? {} : { requestedBy }),
  ...(video === undefined ? {} : { video }),
});

function makeRoom(): void {
  while (held.size > PENDING_MAX) {
    const oldest = [...held.values()].find((entry) => entry.origin === undefined);
    if (oldest === undefined) return;
    held.delete(oldest.requestId);
    log.warn({ requestId: oldest.requestId, tool: oldest.tool }, 'approvals: too many prompts are waiting, so the oldest one was dropped');
  }
}

export function holdPrompt(
  prompt: PendingPrompt,
  owner: object,
  send: SendAnswer,
  tell?: (text: string) => Promise<void>,
  changeVideo?: ChangeVideo,
): boolean {
  const current = held.get(prompt.requestId);
  if (current !== undefined && current.owner !== owner) {
    log.warn({ requestId: prompt.requestId, tool: prompt.tool }, 'approvals: this id already belongs to another prompt, so the new one was refused');
    return false;
  }
  held.set(prompt.requestId, { ...prompt, owner, send, tell, changeVideo });
  makeRoom();
  return true;
}

const seenBy = (entry: PendingPrompt, viewer: string | null): boolean => entry.audience === undefined || (viewer !== null && entry.audience.includes(viewer));

export const pendingPrompts = (): PendingPrompt[] => [...held.values()].map(shown).sort((a, b) => b.at - a.at);

export const promptsSeenBy = (viewer: string | null): PendingPrompt[] => [...held.values()].filter((entry) => seenBy(entry, viewer)).map(shown).sort((a, b) => b.at - a.at);

export const isPromptHeld = (requestId: string): boolean => held.has(requestId);

export function isPromptSeenBy(requestId: string, viewer: string | null): boolean {
  const entry = held.get(requestId);
  return entry !== undefined && seenBy(entry, viewer);
}

export const promptAudience = (requestId: string): readonly string[] | undefined => held.get(requestId)?.audience;

const joinedTo = (users: readonly string[], more: readonly string[]): string[] => [...new Set([...users, ...more])];

export function widenAudience(requestId: string, users: readonly string[]): void {
  const entry = held.get(requestId);
  if (entry?.audience === undefined || entry.video !== undefined) return;
  entry.audience = joinedTo(entry.audience, users);
  entry.joined = joinedTo(entry.joined ?? [], users);
}

export function openAudience(requestId: string): void {
  const entry = held.get(requestId);
  if (entry?.audience === undefined || entry.audienceFixed === true) return;
  delete entry.audience;
  log.info({ requestId }, 'approvals: the agent session asked for the same call, so this approval is shown to every member');
}

export function followAudience(requestId: string, owner: object, audience: readonly string[] | null): void {
  const entry = held.get(requestId);
  if (entry?.owner !== owner) return;
  entry.audienceFixed = true;
  if (audience === null) return;
  const joined = entry.joined ?? [];
  entry.audience = (entry.audience ?? audience).filter((user) => audience.includes(user) || joined.includes(user));
}

const chatNotice = (via: AnsweredVia, behavior: Behavior): string => {
  if (via === 'expiry') return 'Expired, denied.';
  return behavior === 'allow' ? 'Approved on the page.' : 'Denied on the page.';
};

async function tellChat(entry: Held, via: AnsweredVia, behavior: Behavior): Promise<void> {
  const text = chatNotice(via, behavior);
  if (entry.tell === undefined) return;
  await entry.tell(text).catch((err: unknown) => {
    log.warn({ requestId: entry.requestId, err: errMsg(err) }, 'approvals: the chat could not be told the answer');
  });
}

const stale = () => new ApiError('The video quote changed. Review the latest price before approving.', 409);

function checkQuote(entry: Held, quote: unknown): void {
  if (entry.video === undefined) {
    if (quote !== undefined) throw stale();
  } else if (entry.changing === true || quote !== entry.video.quote || Date.now() - entry.at >= APPROVAL_TTL_MS) throw stale();
}

export async function changeVideoModel(id: string, viewer: string | null, model: unknown, quote: unknown): Promise<PendingPrompt> {
  const entry = held.get(id);
  if (!entry?.video || !entry.changeVideo || !seenBy(entry, viewer)) throw new ApiError('no such approval', 404);
  checkQuote(entry, quote);
  if (typeof model !== 'string' || !entry.video.models.some((item) => item.id === model)) throw new ApiError('Choose a compatible video model.', 400);
  entry.changing = true;
  try {
    const next = await entry.changeVideo(model);
    if (held.get(id) !== entry || !seenBy(entry, viewer) || Date.now() - entry.at >= APPROVAL_TTL_MS) throw stale();
    next.apply();
    entry.preview = next.preview;
    entry.video = next.video;
    return shown(entry);
  } finally {
    entry.changing = false;
  }
}

export async function answerPrompt(
  requestId: string,
  behavior: Behavior,
  via: AnsweredVia,
  who: string = via,
  quote?: unknown,
): Promise<PendingPrompt | undefined> {
  const entry = held.get(requestId);
  if (entry === undefined) return undefined;
  if (via === 'page') checkQuote(entry, quote);
  held.delete(requestId);
  log.info({ requestId, tool: entry.tool, behavior, by: who === via ? via : `${via} ${who}` }, ANSWERED[entry.origin ?? 'claude']);
  await entry.send(behavior, via);
  await tellChat(entry, via, behavior);
  return shown(entry);
}

export function forgetPromptsOf(owner: object): void {
  for (const [id, entry] of held) if (entry.owner === owner) held.delete(id);
}

export function cancelPrompt(requestId: string, owner: object): void {
  const entry = held.get(requestId);
  if (entry?.owner !== owner) return;
  held.delete(requestId);
  entry.send('deny', 'cancel').catch((err: unknown) => {
    log.warn({ requestId, err: errMsg(err) }, 'approvals: cancelled prompt could not be answered');
  });
}

export function revokeCallPrompts(route: CallRoute): void {
  for (const entry of [...held.values()])
    if (entry.call !== undefined && sameCall(entry.call.route, route)) cancelPrompt(entry.requestId, entry.owner);
}

export const settlePromptsFor = (name: string, args: Record<string, unknown>): void => {
  for (const [id, entry] of held)
    if (entry.origin === undefined && entry.tool.endsWith(`__${name}`) && previewMatches(entry.preview, args)) {
      held.delete(id);
      log.info({ requestId: id, tool: entry.tool }, 'approvals: the call reached metro, so Claude Code already closed the prompt');
    }
};

export async function expirePrompts(now = Date.now(), ttl = APPROVAL_TTL_MS): Promise<number> {
  const overdue = [...held.values()].filter((entry) => now - entry.at >= ttl);
  for (const entry of overdue)
    await answerPrompt(entry.requestId, 'deny', 'expiry').catch((err: unknown) => {
      log.warn({ requestId: entry.requestId, err: errMsg(err) }, 'approvals: the expiry answer could not be sent');
    });
  return overdue.length;
}

export function startPromptExpiry(): () => void {
  const timer = setInterval(() => {
    expirePrompts().catch((err: unknown) => {
      log.warn({ err: errMsg(err) }, 'approvals: the expiry sweep failed');
    });
  }, SWEEP_MS);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}

export function forgetAllPrompts(): void {
  held.clear();
}
