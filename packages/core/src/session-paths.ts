import { parseId } from './id-shape.js';
import { isRecord } from './is-record.js';

export const SESSION_CHUNK_BYTES = 256 * 1024;

export type SessionPathKind = 'top' | 'worker' | 'file';

export interface SessionPath {
  path: string;
  session: string;
  kind: SessionPathKind;
}

const ID = '[A-Za-z0-9-]{8,64}';
const TOP_RE = new RegExp(`^(${ID})\\.jsonl$`);
const WORKER_RE = new RegExp(`^(${ID})/subagents/agent-[A-Za-z0-9_-]{1,64}\\.jsonl$`);
const FILE_RE = new RegExp(`^(${ID})/(?:subagents/agent-[A-Za-z0-9_-]{1,64}\\.meta\\.json|tool-results/[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})$`);
const SESSION_ID_RE = new RegExp(`^${ID}$`);

export function sessionPath(value: unknown): SessionPath | null {
  if (typeof value !== 'string') return null;
  const top = TOP_RE.exec(value);
  if (top?.[1] !== undefined) return { path: value, session: top[1], kind: 'top' };
  const worker = WORKER_RE.exec(value);
  if (worker?.[1] !== undefined) return { path: value, session: worker[1], kind: 'worker' };
  const file = FILE_RE.exec(value);
  return file?.[1] === undefined ? null : { path: value, session: file[1], kind: 'file' };
}

export const sessionIdOf = (value: unknown): string | null => (typeof value === 'string' && SESSION_ID_RE.test(value) ? value : null);

export const CODEX_SESSION = 'codex:';
export const AGY_SESSION = 'agy:';

const prefixed = (value: unknown, prefix: string): string | null => (typeof value === 'string' && value.startsWith(prefix) ? sessionIdOf(value.slice(prefix.length)) : null);

export const codexThreadOf = (value: unknown): string | null => prefixed(value, CODEX_SESSION);

export const agySessionOf = (value: unknown): string | null => prefixed(value, AGY_SESSION);

export function chatSessionIdOf(value: unknown): string | null {
  const thread = codexThreadOf(value);
  if (thread !== null) return `${CODEX_SESSION}${thread}`;
  const agy = agySessionOf(value);
  return agy === null ? sessionIdOf(value) : `${AGY_SESSION}${agy}`;
}

export const chunkCount = (size: number): number => Math.ceil(size / SESSION_CHUNK_BYTES);

const COMPACT_MARK = '"subtype":"compact_boundary"';

export function compactBoundaryIn(bytes: Buffer, start: number, fileStart: boolean): number | null {
  const at = bytes.lastIndexOf(COMPACT_MARK);
  if (at < 0) return null;
  const line = bytes.lastIndexOf('\n', at);
  if (line >= 0) return start + line + 1;
  return fileStart ? 0 : null;
}

export type SessionRuntime = 'claude' | 'codex' | 'agy';

const SESSION_RUNTIMES: readonly SessionRuntime[] = ['claude', 'codex', 'agy'];

export function sessionRuntimeOf(session: string): SessionRuntime {
  if (codexThreadOf(session) !== null) return 'codex';
  return agySessionOf(session) === null ? 'claude' : 'agy';
}

export interface RuntimeSession {
  session: string;
  from: string | null;
}

export type RuntimeSessions = Partial<Record<SessionRuntime, RuntimeSession>>;

function runtimeSessionOf(runtime: SessionRuntime, raw: unknown): RuntimeSession | null {
  if (!isRecord(raw)) return null;
  const session = chatSessionIdOf(raw.session);
  return session === null || sessionRuntimeOf(session) !== runtime ? null : { session, from: parseId(raw.from) };
}

export function runtimeSessionsOf(raw: unknown): RuntimeSessions {
  const found: RuntimeSessions = {};
  if (!isRecord(raw)) return found;
  for (const runtime of SESSION_RUNTIMES) {
    const entry = runtimeSessionOf(runtime, raw[runtime]);
    if (entry !== null) found[runtime] = entry;
  }
  return found;
}

export interface SessionLeft {
  session: string;
  before: string;
}

export function runtimeSessionsAfter(entries: RuntimeSessions, current: string | null, session: string, left: SessionLeft | null): RuntimeSessions {
  const runtime = sessionRuntimeOf(session);
  const moved = current !== null && sessionRuntimeOf(current) !== runtime;
  const next: RuntimeSessions = moved && left === null ? {} : { ...entries };
  next[runtime] = { session, from: null };
  const away = left === null ? runtime : sessionRuntimeOf(left.session);
  if (left !== null && away !== runtime) next[away] = { session: left.session, from: left.before };
  return next;
}
