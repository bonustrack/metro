import { clip } from '@metro-labs/core/chat';
import { SOME_CHAT, withChatLinks } from '@metro-labs/core/chat-links';
import { ASIDE_TEXT_MAX, CHAT_ASIDES_MAX, mentionNameOf, type ChatAside, type ChatMention } from '@metro-labs/core/chat-mentions';
import { roleUsers, signedInSince, type ChatSeat, type RoleSeat } from '../db/chat-seats.js';
import { asidesBefore, chatAgentOf, chatAuthors, organizationPeople, peopleOf, type ChatRow, type Person } from '../db/chats.js';
import type { Database } from '../db/client.js';
import { messageView, senderOf, type ChatKeys } from './model.js';

const CONTEXT_BYTES_MAX = 24 * 1024;

const named = (id: string, person: { name: string | null; email: string | null }): ChatMention[] => {
  const name = mentionNameOf(person);
  return name === null ? [] : [{ id, name }];
};

export const wordsOnly = (text: string): string => withChatLinks(text, () => SOME_CHAT);

export async function mentionable(db: Database, chat: Pick<ChatRow, 'id' | 'owner' | 'agent' | 'createdBy' | 'shared'>, members: readonly string[], author: string, roles: readonly RoleSeat[] = [], guests: readonly ChatSeat[] = []): Promise<ChatMention[]> {
  const inRoles = (): Promise<string[]> => roleUsers(db, chat.owner, roles.map((seat) => seat.role));
  const [agent, people, invited, arrived] = await Promise.all([
    chatAgentOf(db, chat.owner, chat.agent),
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
  return [...(agent === null ? [] : named(agent.id, { name: agent.name, email: null })), ...others];
}

function asideOf(author: Person | undefined, text: string | null, files: readonly { name: string }[]): ChatAside | null {
  const lines = [...(text === null || text.trim() === '' ? [] : [clip(text, ASIDE_TEXT_MAX)]), ...files.map((file) => `[file: ${file.name}]`)];
  return lines.length === 0 ? null : { ...senderOf(author), text: lines.join('\n') };
}

export async function contextBefore(db: Database, open: { row: ChatRow; keys: ChatKeys }, seq: number): Promise<string | null> {
  const rows = await asidesBefore(db, open.row.id, seq, CHAT_ASIDES_MAX);
  if (rows.length === 0) return null;
  const authors = new Map((await peopleOf(db, rows.flatMap((row) => (row.author === null ? [] : [row.author])))).map((person) => [person.id, person]));
  const asides: ChatAside[] = [];
  let bytes = 0;
  for (const row of rows) {
    const { text, files } = messageView(open.keys, open.row.owner, row);
    const aside = asideOf(authors.get(row.author ?? ''), text, files);
    if (aside === null) continue;
    bytes += Buffer.byteLength(JSON.stringify(aside));
    if (bytes > CONTEXT_BYTES_MAX) break;
    asides.unshift(aside);
  }
  return asides.length === 0 ? null : JSON.stringify(asides);
}
