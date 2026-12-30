import { builtInDaemon } from '../auth/daemon.js';
import { isRecord } from '../read.js';
import { callRaw } from './client.js';
import { readEventStream } from './event-stream.js';

export type LiveNotice = { t: 'chat'; chat: string } | { t: 'chats'; tags?: true } | { t: 'approvals'; agent: string } | { t: 'access' } | { t: 'routines' };

export interface LiveHandlers {
  onOpen: () => void;
  onNotice: (notice: LiveNotice) => void;
  checkAccount?: () => void;
}

const IDLE_MS = 40_000;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{10}$/;

const idOf = (value: unknown): string | null => (typeof value === 'string' && ID_RE.test(value) ? value : null);

function parsed(data: string): unknown {
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

const chatsNotice = (tags: unknown): LiveNotice => (tags === true ? { t: 'chats', tags } : { t: 'chats' });

export function liveNoticeOf(data: string): LiveNotice | null {
  const raw = parsed(data);
  if (!isRecord(raw)) return null;
  if (raw.t === 'chats') return chatsNotice(raw.tags);
  if (raw.t === 'access' || raw.t === 'routines') return { t: raw.t };
  const id = idOf(raw.t === 'chat' ? raw.chat : raw.agent);
  if (id === null) return null;
  if (raw.t === 'chat') return { t: 'chat', chat: id };
  return raw.t === 'approvals' ? { t: 'approvals', agent: id } : null;
}

export function followLive(signal: AbortSignal, handlers: LiveHandlers): Promise<void> {
  const open = (bound: AbortSignal): Promise<Response> =>
    callRaw({ method: 'GET', base: builtInDaemon(), path: '/api/live', headers: { accept: 'text/event-stream' }, signal: bound, ...(handlers.checkAccount === undefined ? {} : { checkAccount: handlers.checkAccount }) });
  return readEventStream(open, (message) => {
    const notice = liveNoticeOf(message.data);
    if (notice !== null) handlers.onNotice(notice);
    return true;
  }, { signal, idleMs: IDLE_MS, onOpen: handlers.onOpen });
}
