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

export const codexThreadOf = (value: unknown): string | null => (typeof value === 'string' && value.startsWith(CODEX_SESSION) ? sessionIdOf(value.slice(CODEX_SESSION.length)) : null);

export function chatSessionIdOf(value: unknown): string | null {
  const thread = codexThreadOf(value);
  return thread === null ? sessionIdOf(value) : `${CODEX_SESSION}${thread}`;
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
