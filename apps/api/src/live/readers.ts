import { usersReachingAgents } from '@metro-labs/connectors/db/agent-access';
import { memberAccess } from '../chats/model.js';
import { rolesHeld, roleSeatsOf, seatsOf } from '../db/chat-seats.js';
import { chatOf } from '../db/chats.js';
import type { Database } from '../db/client.js';
import type { ChatReaders } from './hub.js';
import type { ChatReach } from './notices.js';

export async function reachOf(db: Database, owner: string, chat: string): Promise<ChatReach | null> {
  const row = await chatOf(db, owner, chat);
  if (row === null) return null;
  const [seats, roles] = await Promise.all([seatsOf(db, [chat]), roleSeatsOf(db, [chat])]);
  return { row, seats: seats.get(chat) ?? [], roles: roles.get(chat) ?? [] };
}

export const chatReaders =
  (db: () => Database): ChatReaders =>
  async (owner, chat, users, before) => {
    const now = await reachOf(db(), owner, chat);
    const reaches = now === null ? before : [now, ...before];
    const roled = reaches.some((reach) => reach.roles.length > 0);
    const agents = reaches[0]?.row.agents;
    const allowed = agents === undefined ? new Set<string>() : await usersReachingAgents(db(), owner, agents, users);
    const readers = new Set<string>();
    await Promise.all(
      [...allowed].map(async (user) => {
        const held = roled ? await rolesHeld(db(), owner, user) : new Set<string>();
        if (reaches.some((reach) => memberAccess(reach.row, user, { agent: true, seats: reach.seats, roles: reach.roles, held }) !== null)) readers.add(user);
      }),
    );
    return readers;
  };
