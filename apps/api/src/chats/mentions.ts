import { SOME_CHAT, withChatLinks } from '@metro-labs/core/chat-links';
import { mentionNameOf, type ChatMention } from '@metro-labs/core/chat-mentions';
import { agentNames } from '../db/chat-agents.js';
import { roleUsers, signedInSince, type ChatSeat, type RoleSeat } from '../db/chat-seats.js';
import { chatAuthors, organizationPeople, peopleOf } from '../db/chat-people.js';
import type { ChatRow } from '../db/chats.js';
import type { Database } from '../db/client.js';

const named = (id: string, person: { name: string | null; email: string | null }): ChatMention[] => {
  const name = mentionNameOf(person);
  return name === null ? [] : [{ id, name }];
};

export const wordsOnly = (text: string): string => withChatLinks(text, () => SOME_CHAT);

export async function mentionable(db: Database, chat: Pick<ChatRow, 'id' | 'owner' | 'agents' | 'createdBy' | 'shared'>, members: readonly string[], author: string, roles: readonly RoleSeat[] = [], guests: readonly ChatSeat[] = []): Promise<ChatMention[]> {
  const inRoles = (): Promise<string[]> => roleUsers(db, chat.owner, roles.map((seat) => seat.role));
  const [names, people, invited, arrived] = await Promise.all([
    agentNames(db, chat.owner, chat.agents),
    chat.shared === 'organization' ? organizationPeople(db, chat.owner) : inRoles().then((users) => peopleOf(db, [chat.createdBy, ...members, ...users])),
    peopleOf(db, guests.map((seat) => seat.user)),
    signedInSince(db, guests),
  ]);
  const authors = await chatAuthors(db, chat.id, invited.filter((guest) => !arrived.has(guest.id)).map((guest) => guest.id));
  for (const guest of invited) {
    if (people.some((person) => person.id === guest.id)) continue;
    people.push(arrived.has(guest.id) || authors.has(guest.id) ? guest : { ...guest, name: null });
  }
  const others = people.filter((person) => person.id !== author).flatMap((person) => named(person.id, person));
  return [...chat.agents.flatMap((agent) => named(agent, { name: names.get(agent) ?? null, email: null })), ...others];
}
