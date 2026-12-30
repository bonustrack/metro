import type { ChatSeat, RoleSeat } from '../db/chat-seats.js';
import type { ChatRow } from '../db/chats.js';

export type Notice = { t: 'chat'; chat: string } | { t: 'chats'; tags?: true } | { t: 'approvals'; agent: string } | { t: 'access' } | { t: 'routines' };

export interface ChatReach {
  row: ChatRow;
  seats: ChatSeat[];
  roles: RoleSeat[];
}

export interface LiveNotices {
  chat: (owner: string, chat: string, before?: ChatReach) => void;
  person: (owner: string, user: string) => void;
  everyone: (owner: string) => void;
  routines: (owner: string) => void;
}
