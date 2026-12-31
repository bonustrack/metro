import { NotFoundError } from '@metro-labs/client/api/client';
import { CHAT_NOW_SINCE, nowTurn } from '@metro-labs/client/api/chat-turns';
import { viewTicket } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { inOrder, withFreshTicket } from './chat-handover.js';
import { heldAs, leftForWatch } from './chat-sends.js';
import type { LiveTurn } from './chat-turn.js';

export interface NowApi {
  now: typeof nowTurn;
  renew: typeof viewTicket;
}

const NOW_API: NowApi = { now: nowTurn, renew: viewTicket };

export const nowAllowed = (status: ServerStatus | undefined): boolean => status !== undefined && status.state === 'live' && !olderThan(status.version, CHAT_NOW_SINCE);

export function nowTarget(later: readonly string[], live: LiveTurn, allowed: boolean, agent?: string): string | null {
  if (!allowed || live.phase !== 'live') return null;
  const next = later.find((id) => !live.answers.includes(id));
  return next === undefined || leftForWatch(heldAs(next, agent)) ? null : next;
}

export interface NowAsk {
  chat: string;
  host: string;
  ticket: string;
  message: string;
  agent?: string;
}

export async function sendNow(ask: NowAsk, api: NowApi = NOW_API): Promise<boolean> {
  const hurry = (ticket: string): Promise<boolean> => api.now(ask.host, ask.message, ticket);
  try {
    return (await inOrder(heldAs(ask.chat, ask.agent), () => withFreshTicket(ask.ticket, () => api.renew(ask.chat, ask.agent), hurry))).value;
  } catch (err) {
    if (err instanceof NotFoundError) return false;
    throw err;
  }
}
