import { createHash } from 'node:crypto';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { readJson, writeSecure } from '@metro-labs/core/secure-fs';
import { canonicalJson } from '@metro-labs/http/args-digest';
import { APPROVAL_ID_RE, APPROVAL_TTL_MS } from '@metro-labs/http/approval-rules';
import { CHAT_USER_RE } from '@metro-labs/http/chat-ticket';
import { CHAT_ASKERS_MAX, mcpCallsOf, splitMcpTool, type McpApproval } from '@metro-labs/http/mcp-server-protocol';

const PREVIEW_MAX = 1000;
const MARK_MS = 10 * 60_000;
const KEPT_MAX = 5_000;
const MARK_RE = /^[A-Za-z0-9_-]{43}$/;

interface Asked {
  at: number;
  users: string[];
  older?: true;
  flying?: number;
}

interface Kept {
  marks: Map<string, Asked>;
  asks: Map<string, Asked>;
  open: Map<string, number>;
}

let file: string | undefined;
let kept: Kept = { marks: new Map(), asks: new Map(), open: new Map() };
let olderSaid = false;

export function serverPreview(args: Record<string, unknown>): string {
  const points = Array.from(canonicalJson(args));
  return points.length <= PREVIEW_MAX ? points.join('') : `${points.slice(0, PREVIEW_MAX - 1).join('')}…`;
}

const markOf = (tool: string, preview: string): string => createHash('sha256').update(`${tool}\n${preview}`, 'utf8').digest('base64url');

const together = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b])].slice(0, CHAT_ASKERS_MAX);

function trim<T>(entries: Map<string, T>, at: (entry: T) => number, ttl: number, now: number): void {
  for (const [key, entry] of entries) if (now - at(entry) >= ttl || at(entry) > now) entries.delete(key);
  const oldest = [...entries].sort(([, a], [, b]) => at(a) - at(b));
  for (const [key] of oldest.slice(0, Math.max(0, entries.size - KEPT_MAX))) entries.delete(key);
}

function prune(now: number): void {
  trim(kept.marks, (entry) => entry.at, MARK_MS, now);
  trim(kept.asks, (entry) => entry.at, APPROVAL_TTL_MS, now);
  trim(kept.open, (at) => at, APPROVAL_TTL_MS, now);
}

const stored = ({ at, users }: Asked): { at: number; users: string[] } => ({ at, users });

function save(): void {
  if (file === undefined) return;
  const entries = (map: Map<string, Asked>): Record<string, unknown> => Object.fromEntries([...map].map(([key, entry]) => [key, stored(entry)]));
  try {
    writeSecure(file, `${JSON.stringify({ version: 2, marks: entries(kept.marks), asks: entries(kept.asks), open: Object.fromEntries(kept.open) })}\n`);
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'mcp-server: the chat calls could not be saved, so they are kept in memory only');
  }
}

function usersOf(raw: unknown): string[] {
  const users: unknown[] = Array.isArray(raw) ? raw : [];
  return users.filter((user): user is string => typeof user === 'string' && CHAT_USER_RE.test(user)).slice(0, CHAT_ASKERS_MAX);
}

function askedOf(raw: unknown): Asked | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? { at: raw, users: [], older: true } : null;
  return isRecord(raw) && typeof raw.at === 'number' && Number.isFinite(raw.at) ? { at: raw.at, users: usersOf(raw.users) } : null;
}

function entriesOf(raw: unknown, re: RegExp): Map<string, Asked> {
  const out = new Map<string, Asked>();
  for (const [key, value] of Object.entries(isRecord(raw) ? raw : {})) {
    const asked = askedOf(value);
    if (re.test(key) && asked !== null) out.set(key, asked);
  }
  return out;
}

function openOf(raw: unknown): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, at] of Object.entries(isRecord(raw) ? raw : {})) if (APPROVAL_ID_RE.test(id) && typeof at === 'number' && Number.isFinite(at)) out.set(id, at);
  return out;
}

const parse = (raw: unknown): Kept =>
  isRecord(raw) && (raw.version === 1 || raw.version === 2)
    ? { marks: entriesOf(raw.marks, MARK_RE), asks: entriesOf(raw.asks, APPROVAL_ID_RE), open: openOf(raw.open) }
    : { marks: new Map(), asks: new Map(), open: new Map() };

export function setChatMarksFile(path: string, now = Date.now()): void {
  file = path;
  kept = parse(readJson<unknown>(path, null, { warn: 'mcp-server: the chat calls file is not valid JSON, so it was ignored' }));
  prune(now);
}

function marksOf(args: Record<string, unknown>): string[] {
  try {
    return mcpCallsOf(args).flatMap((call) => (splitMcpTool(call.tool) === null ? [] : [markOf(call.tool, serverPreview(call.arguments))]));
  } catch (err) {
    log.debug({ err: errMsg(err) }, 'mcp-server: a chat tool_call named no call to mark');
    return [];
  }
}

export function markChatCalls(args: Record<string, unknown>, users: readonly string[], now = Date.now()): string[] {
  const marks = marksOf(args);
  for (const mark of marks) {
    const held = kept.marks.get(mark);
    kept.marks.set(mark, { at: now, users: together(held?.users ?? [], users), flying: (held?.flying ?? 0) + 1 });
  }
  prune(now);
  if (marks.length > 0) save();
  return marks;
}

function landed(mark: string, exact: boolean): void {
  const held = kept.marks.get(mark);
  if (held === undefined) return;
  held.flying = Math.max(0, (held.flying ?? 1) - 1);
  if (exact && held.flying === 0) kept.marks.delete(mark);
}

function addAsked(id: string, users: readonly string[], now: number): string[] {
  const asked = kept.asks.get(id);
  const all = together(asked?.users ?? [], users);
  kept.asks.set(id, { at: asked?.at ?? now, users: all });
  return all;
}

export function chatCallAnswered(marks: readonly string[], users: readonly string[], ids: readonly string[] | null, now = Date.now()): void {
  for (const mark of marks) landed(mark, ids !== null);
  for (const id of ids ?? []) if (!kept.open.has(id)) addAsked(id, users, now);
  save();
}

export function sessionCallAnswered(ids: readonly string[], now = Date.now()): void {
  if (ids.length === 0) return;
  for (const id of ids) {
    kept.asks.delete(id);
    kept.open.set(id, now);
  }
  prune(now);
  save();
}

function sayOlder(asked: Asked): void {
  if (asked.older !== true || olderSaid) return;
  olderSaid = true;
  log.info('mcp-server: a chat approval an older version of Metro recorded names nobody, so it is shown to nobody until it expires');
}

function askedBefore(id: string): string[] | null {
  const asked = kept.asks.get(id);
  if (asked === undefined) return null;
  sayOlder(asked);
  return asked.users;
}

export function askedByChat(approval: Pick<McpApproval, 'id' | 'connector' | 'tool' | 'preview'>, now = Date.now()): string[] | null {
  prune(now);
  if (kept.open.has(approval.id)) return null;
  const mark = markOf(`${approval.connector}.${approval.tool}`, approval.preview);
  const marked = kept.marks.get(mark);
  if (marked === undefined) return askedBefore(approval.id);
  sayOlder(marked);
  if ((marked.flying ?? 0) === 0) kept.marks.delete(mark);
  const users = addAsked(approval.id, marked.users, now);
  save();
  return users;
}

export function forgetChatMarks(): void {
  file = undefined;
  kept = { marks: new Map(), asks: new Map(), open: new Map() };
  olderSaid = false;
}
