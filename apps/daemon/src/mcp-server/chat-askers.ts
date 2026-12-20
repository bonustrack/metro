import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';

export const ASKER_WAIT_MS = 2_000;
const KEPT_MS = 10 * 60_000;
const KEPT_MAX = 5_000;
const TOOL_USE_META = 'claudecode/toolUseId';
const CODEX_CALL_META = 'callId';
const TOOL_USE_RE = /^[A-Za-z0-9_-]{1,128}$/;

interface Known {
  users: string[];
  at: number;
}

const known = new Map<string, Known>();
const waiting = new Map<string, Set<(users: string[]) => void>>();
let streamAskers: (stream: string) => string[] = () => [];

export function setStreamAskers(lookup: (stream: string) => string[]): void {
  streamAskers = lookup;
}

export function toolUseOf(meta: unknown): string | undefined {
  const id = isRecord(meta) ? (meta[TOOL_USE_META] ?? meta[CODEX_CALL_META]) : undefined;
  return typeof id === 'string' && TOOL_USE_RE.test(id) ? id : undefined;
}

function prune(now: number): void {
  for (const [id, entry] of known) if (now - entry.at >= KEPT_MS || entry.at > now) known.delete(id);
  while (known.size > KEPT_MAX) known.delete(known.keys().next().value ?? '');
}

export function noteChatCall(toolUse: string, users: readonly string[], now = Date.now()): void {
  if (!TOOL_USE_RE.test(toolUse)) return;
  const asked = [...new Set(users)];
  const waiters = waiting.get(toolUse);
  if (waiters !== undefined) {
    waiting.delete(toolUse);
    for (const wake of waiters) wake(asked);
    return;
  }
  prune(now);
  known.set(toolUse, { users: asked, at: now });
}

export function chatCallAskers(toolUse: string | undefined, waitMs = ASKER_WAIT_MS): Promise<string[]> {
  if (toolUse === undefined) return Promise.resolve([]);
  const found = known.get(toolUse);
  if (found !== undefined) {
    known.delete(toolUse);
    return Promise.resolve(found.users);
  }
  return new Promise((resolve) => {
    const waiters = waiting.get(toolUse) ?? new Set<(users: string[]) => void>();
    const timer = setTimeout(() => {
      waiters.delete(wake);
      if (waiters.size === 0 && waiting.get(toolUse) === waiters) waiting.delete(toolUse);
      log.info({ toolUse }, 'mcp-server: Metro could not tell who in the chat asked for this call, so an approval it needs is shown to nobody');
      resolve([]);
    }, waitMs);
    const wake = (users: string[]): void => {
      clearTimeout(timer);
      resolve(users);
    };
    waiters.add(wake);
    waiting.set(toolUse, waiters);
  });
}

export function callAskers(meta: unknown, stream: string | undefined, waitMs = ASKER_WAIT_MS): Promise<string[]> {
  const toolUse = toolUseOf(meta);
  if (toolUse === undefined && stream !== undefined) return Promise.resolve(streamAskers(stream));
  return chatCallAskers(toolUse, waitMs);
}

export function forgetChatCalls(): void {
  known.clear();
  waiting.clear();
}
