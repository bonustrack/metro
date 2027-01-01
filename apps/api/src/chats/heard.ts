import { clip, type ChatFile } from '@metro-labs/core/chat';
import { askedNote, HEARD_CHARS_MAX, runNote, type Room } from '@metro-labs/core/chat-agents';
import { ASIDE_TEXT_MAX, CHAT_ASIDES_MAX, HEARD_MAX, HEARD_TEXT_MAX, type ChatAside } from '@metro-labs/core/chat-mentions';
import { agentNames, agentRowOf } from '../db/chat-agents.js';
import { peopleOf, type Person } from '../db/chat-people.js';
import { lastAsked, unreadBy, type Span } from '../db/chat-runs.js';
import { messageOf, type ChatRow, type MessageRow } from '../db/chats.js';
import type { Database } from '../db/client.js';
import { markIn, NO_NAME, said, type FileMark } from './agent-history.js';
import { messageView, senderOf, type ChatKeys } from './model.js';

const CONTEXT_BYTES_MAX = 24 * 1024;

export interface Open {
  row: ChatRow;
  keys: ChatKeys;
}

interface Names {
  people: ReadonlyMap<string, Person>;
  agents: ReadonlyMap<string, string>;
}

async function namesOf(db: Database, row: ChatRow, rows: readonly MessageRow[]): Promise<Names> {
  const authors = rows.flatMap((one) => (one.author === null ? [] : [one.author]));
  const writers = rows.flatMap((one) => [...(typeof one.agent === 'string' ? [one.agent] : []), ...Object.keys(one.asked ?? {})]);
  const [people, agents] = await Promise.all([peopleOf(db, authors), agentNames(db, row.owner, [...row.agents, ...writers])]);
  return { people: new Map(people.map((person) => [person.id, person])), agents };
}

const nameIn = (names: Names, agent: string | null | undefined): string => names.agents.get(agent ?? '') ?? NO_NAME;

const nameMark: FileMark = (file) => `[file: ${file.name}]`;

function wordsOf(text: string | null, files: readonly ChatFile[], max: number, mark: FileMark = nameMark): string {
  return [...(text === null || text.trim() === '' ? [] : [clip(text, max)]), ...files.map(mark)].join('\n');
}

type Said = ReturnType<typeof messageView>;

const spoken = (row: MessageRow, view: Said, mark: FileMark | undefined): string =>
  row.role === 'assistant' ? clip(said(view.reply?.parts ?? [], mark), HEARD_TEXT_MAX) : wordsOf(view.text, view.files, row.role === 'aside' ? ASIDE_TEXT_MAX : HEARD_TEXT_MAX, mark);

function itemOf({ keys, row: chat }: Open, names: Names, row: MessageRow): ChatAside | null {
  const view = messageView(keys, chat.owner, row);
  const asked = Object.keys(row.asked ?? {});
  const text = spoken(row, view, markIn(chat).mark);
  if (text === '') return null;
  if (row.role === 'assistant' || view.via !== undefined) return { name: nameIn(names, row.agent ?? asked[0]), email: null, text, kind: 'agent' };
  const person = { ...senderOf(names.people.get(row.author ?? '')), text };
  return row.role === 'aside' ? person : { ...person, kind: 'heard', ...(asked.length === 0 ? {} : { to: asked.map((agent) => nameIn(names, agent)).join(', ') }) };
}

interface Batch {
  items: ChatAside[];
  omitted: number;
  newest: MessageRow | null;
}

function fitted(items: readonly (ChatAside | null)[], several: boolean): { items: ChatAside[]; left: number } {
  const kept: ChatAside[] = [];
  let chars = 0;
  let bytes = 0;
  for (const [back, item] of [...items].reverse().entries()) {
    if (item === null) continue;
    chars += item.text.length;
    bytes += several ? 0 : Buffer.byteLength(JSON.stringify(item));
    if (chars > HEARD_CHARS_MAX || bytes > CONTEXT_BYTES_MAX || (!several && kept.length >= CHAT_ASIDES_MAX)) return { items: kept, left: items.length - back };
    kept.unshift(item);
  }
  return { items: kept, left: 0 };
}

export async function batchOf(db: Database, open: Open, agent: string, span: Span): Promise<Batch> {
  const { rows, total } = await unreadBy(db, open.row.id, agent, span, HEARD_MAX);
  if (rows.length === 0) return { items: [], omitted: 0, newest: null };
  const names = await namesOf(db, open.row, rows);
  const { items, left } = fitted(rows.map((row) => itemOf(open, names, row)), open.row.agents.length > 1);
  return { items, omitted: total - rows.length + left, newest: rows.findLast((row) => row.role !== 'aside') ?? null };
}

export async function roomOf(db: Database, row: ChatRow, agent: string, omitted: number): Promise<Room> {
  const names = await agentNames(db, row.owner, row.agents);
  return { me: names.get(agent) ?? NO_NAME, others: row.agents.filter((one) => one !== agent).map((one) => names.get(one) ?? NO_NAME), omitted };
}

export async function quoteOf(db: Database, open: Open, id: string | undefined): Promise<Room['quote']> {
  const row = id === undefined ? null : await messageOf(db, open.row.id, id);
  if (row === null) return undefined;
  const text = said(messageView(open.keys, open.row.owner, row).reply?.parts ?? []);
  return text === '' ? undefined : { name: nameIn(await namesOf(db, open.row, [row]), row.agent), text };
}

export async function contextFor(db: Database, open: Open, agent: string, seq: number, quote: Room['quote']): Promise<string | null> {
  const [asked, held] = await Promise.all([lastAsked(db, open.row.id, agent, seq), agentRowOf(db, open.row.id, agent)]);
  const read = held === null || held.cursor >= seq ? 0 : held.cursor;
  const { items, omitted } = await batchOf(db, open, agent, { after: Math.max(asked, read), before: seq });
  if (open.row.agents.length > 1) items.unshift({ name: 'Metro', email: null, text: askedNote({ ...(await roomOf(db, open.row, agent, omitted)), ...(quote === undefined ? {} : { quote }) }), kind: 'metro' });
  return items.length === 0 ? null : JSON.stringify(items);
}

export const runWords = async (db: Database, row: ChatRow, agent: string, omitted: number): Promise<string> => runNote(await roomOf(db, row, agent, omitted));
