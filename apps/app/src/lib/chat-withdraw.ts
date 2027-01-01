import type { QueryClient } from '@tanstack/react-query';
import { NotFoundError } from '@metro-labs/client/api/client';
import { CHAT_WITHDRAW_SINCE, withdrawTurn } from '@metro-labs/client/api/chat-turns';
import { removeMessage, viewTicket, type ChatMessage } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { inOrder, withFreshTicket } from './chat-handover.js';
import { dropMessage, lacksMessage, refreshChat } from './chat-queries.js';
import { isOwn } from './chat-recall.js';
import { heldAs, pullSend } from './chat-sends.js';
import type { LiveTurn } from './chat-turn.js';
import { logError } from './log.js';

const STARTED = 'The agent already started on this message.';

export interface WithdrawApi {
  withdraw: typeof withdrawTurn;
  renew: typeof viewTicket;
  remove: typeof removeMessage;
}

const WITHDRAW_API: WithdrawApi = { withdraw: withdrawTurn, renew: viewTicket, remove: removeMessage };

export interface Holder {
  host: string;
  ticket: string;
  agent?: string;
}

export interface WithdrawAsk {
  chat: string;
  message: string;
  holders: readonly Holder[];
}

const withdrawAllowed = (status: ServerStatus | undefined): boolean => status?.state === 'live' && !olderThan(status.version, CHAT_WITHDRAW_SINCE);

export const withdrawables = (later: readonly string[], live: LiveTurn, writes: boolean, status: ServerStatus | undefined): string[] =>
  writes && live.phase !== 'idle' && withdrawAllowed(status) ? later.filter((id) => !live.answers.includes(id)) : [];

export const canWithdraw = (message: ChatMessage, me: string | null, holders: readonly Holder[]): boolean => holders.length > 0 && message.seq > 1 && isOwn(message, me);

async function takeBack({ chat, message }: WithdrawAsk, { host, ticket, agent }: Holder, api: WithdrawApi): Promise<void> {
  const ask = (now: string): Promise<boolean> => api.withdraw(host, message, now);
  try {
    if (!(await withFreshTicket(ticket, () => api.renew(chat, agent), ask)).value) throw new Error(STARTED);
  } catch (err) {
    if (!(err instanceof NotFoundError)) throw err;
  }
}

export async function withdrawMessage(client: QueryClient, ask: WithdrawAsk, api: WithdrawApi = WITHDRAW_API): Promise<void> {
  const { chat, message, holders } = ask;
  const putBack: (() => void)[] = [];
  try {
    for (const holder of holders) {
      await inOrder(heldAs(chat, holder.agent), () => {
        putBack.push(pullSend(heldAs(message, holder.agent)));
        return takeBack(ask, holder, api);
      });
    }
    await api.remove(chat, message);
  } catch (err) {
    await refreshChat(client, chat);
    if (!lacksMessage(client, chat, message)) {
      for (const put of putBack) put();
      throw err;
    }
  }
  await dropMessage(client, chat, message);
  refreshChat(client, chat).catch(logError('chat refresh'));
}
