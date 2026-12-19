import { watchTicket } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { TURN_API, type TurnApi } from './chat-handover.js';
import { useBoxStatus } from './chat-queries.js';
import { createStore } from './store.js';

export const CHAT_WATCH_SINCE = '0.1.0-beta.402';

export const READ_ONLY = 'You can read this chat, not write in it.';

const readOnly = (): Promise<never> => Promise.reject(new Error(READ_ONLY));

export const WATCH_API: TurnApi = { ...TURN_API, send: readOnly, stop: readOnly, renew: watchTicket, upload: readOnly, resend: readOnly };

const refused = createStore<ReadonlySet<string>>(() => new Set());

export function refuseWatch(host: string): void {
  const now = refused.get();
  if (!now.has(host)) refused.set(new Set([...now, host]));
}

export const watchAllowed = (status: ServerStatus | undefined): boolean => status !== undefined && status.state === 'live' && !olderThan(status.version, CHAT_WATCH_SINCE);

export interface Watching {
  host: string | null;
  waiting: boolean;
}

const NOT_WATCHING: Watching = { host: null, waiting: false };
const WAITING: Watching = { host: null, waiting: true };

export function useWatching(host: string | null, watch: string): Watching {
  const wanted = host !== null && watch !== '';
  const status = useBoxStatus(wanted ? host : null);
  const off = refused.use();
  if (!wanted || off.has(host)) return NOT_WATCHING;
  if (status === undefined) return WAITING;
  return watchAllowed(status) ? { host, waiting: false } : NOT_WATCHING;
}
