import type { ChatFile, ChatPart } from '@metro-labs/core/chat';
import { sharedFileText } from '@metro-labs/core/chat-sessions';
import { parseId } from '@metro-labs/core/ids';
import { agentNames } from '../db/chat-agents.js';
import { peopleOf, type Person } from '../db/chat-people.js';
import { messagesOf, type ChatRow, type MessageRow } from '../db/chats.js';
import { messageView, senderOf, type MessageView } from './model.js';
import { keysOf, type ChatsDeps } from './read.js';

export const NO_NAME = 'An agent';
const BUDGET = 200_000;
const TEXT_MAX = 12_000;
const CALLS_MAX = 30;
const INPUT_MAX = 400;
const RESULT_MAX = 800;

interface ToolCall {
  name: string;
  input: string;
  result: string | null;
}

export interface HistoryEntry {
  role: 'person' | 'agent';
  name: string | null;
  text: string;
  tools: string[];
  calls: ToolCall[];
}

interface Earlier {
  entries: HistoryEntry[];
  older: number;
}

export const writersOf = (views: readonly MessageView[]): string[] => views.flatMap((view) => [...(view.agent === undefined ? [] : [view.agent]), ...(view.via === undefined ? [] : Object.keys(view.asked ?? {}))]);

const clipped = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

export type FileMark = (file: ChatFile) => string;

const nameMark: FileMark = (file) => `[file: "${file.name}"]`;

export const said = (parts: readonly ChatPart[], mark: FileMark = nameMark): string =>
  parts.flatMap((part) => (part.type === 'text' && part.note !== true && part.text.trim() !== '' ? [part.text.trim()] : part.type === 'file' ? [mark(part.file)] : [])).join('\n\n');

const callsOf = (parts: readonly ChatPart[]): ToolCall[] =>
  parts
    .flatMap((part) => (part.type === 'tool' && part.worker === undefined ? [{ name: part.name, input: clipped(part.input, INPUT_MAX), result: part.result === null ? null : clipped(part.result, RESULT_MAX) }] : []))
    .slice(0, CALLS_MAX);

export interface Reader {
  agent: string;
  names: ReadonlyMap<string, string>;
  mark?: FileMark;
}

export const markIn = (chat: Pick<ChatRow, 'agents'>): { mark?: FileMark } => (chat.agents.length > 1 ? { mark: sharedFileText } : {});

const otherAgent = ({ agent, names }: Reader, writer: string | undefined): string | null => (writer === undefined || writer === agent ? null : (names.get(writer) ?? NO_NAME));

const speakerOf = (view: MessageView, people: ReadonlyMap<string, Person>, reader: Reader): string => {
  const { name } = senderOf(view.author === null ? undefined : people.get(view.author));
  if (view.via === undefined) return name;
  const sender = otherAgent(reader, Object.keys(view.asked ?? {})[0]);
  return sender === null ? `You, from another chat of yours, for ${name}` : `${sender}, from another chat, for ${name}`;
};

function personEntry(view: MessageView, people: ReadonlyMap<string, Person>, reader: Reader): HistoryEntry | null {
  const files = view.files.map(reader.mark ?? nameMark);
  const text = [view.text ?? '', ...files].filter((line) => line.trim() !== '').join('\n');
  return text === '' ? null : { role: 'person', name: speakerOf(view, people, reader), text: clipped(text, TEXT_MAX), tools: [], calls: [] };
}

export function entryOf(view: MessageView, people: ReadonlyMap<string, Person>, reader: Reader): HistoryEntry | null {
  if (view.role === 'user' && view.aside !== true) return personEntry(view, people, reader);
  if (view.role !== 'assistant' || view.reply === null) return null;
  const text = said(view.reply.parts, reader.mark);
  const other = otherAgent(reader, view.agent);
  const calls = other === null ? callsOf(view.reply.parts) : [];
  return text === '' && calls.length === 0 ? null : { role: 'agent', name: other, text: clipped(text, TEXT_MAX), tools: calls.map((call) => call.name), calls };
}

const sizeOf = (entry: HistoryEntry): number => entry.text.length + entry.calls.reduce((sum, call) => sum + call.name.length + call.input.length + (call.result?.length ?? 0), 0);

function budgeted(entries: readonly HistoryEntry[]): Earlier {
  let used = 0;
  let first = entries.length;
  while (first > 0) {
    const entry = entries[first - 1];
    if (entry === undefined || used + sizeOf(entry) > BUDGET) break;
    used += sizeOf(entry);
    first -= 1;
  }
  return { entries: entries.slice(first), older: first };
}

const spoken = (row: MessageRow): boolean => row.role === 'user' || row.role === 'assistant';

function missedOf(rows: readonly MessageRow[], entries: readonly (HistoryEntry | null)[], from: string, before: string | null): Earlier | null {
  if (from === before) return { entries: [], older: 0 };
  const start = rows.findIndex((row) => row.id === from);
  return start === -1 ? null : budgeted(entries.slice(start).filter((entry): entry is HistoryEntry => entry !== null));
}

export async function chatHistory(deps: ChatsDeps, chat: ChatRow, agent: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const db = deps.db();
  const before = parseId(input.before);
  const from = parseId(input.from);
  const rows = await messagesOf(db, chat.id);
  const end = before === null ? -1 : rows.findIndex((row) => row.id === before);
  const earlier = (end === -1 ? rows : rows.slice(0, end)).filter(spoken);
  const keys = keysOf(deps);
  const views = earlier.map((row) => messageView(keys, chat.owner, row));
  const people = new Map((await peopleOf(db, views.flatMap((view) => (view.author === null ? [] : [view.author])))).map((person) => [person.id, person]));
  const reader = { agent, names: await agentNames(db, chat.owner, writersOf(views)), ...markIn(chat) };
  const entries = views.map((view) => entryOf(view, people, reader));
  const history = budgeted(entries.filter((entry): entry is HistoryEntry => entry !== null));
  const missed = from === null ? undefined : missedOf(earlier, entries, from, before);
  return { history: history.entries, older: history.older, ...(missed === undefined ? {} : { missed: missed?.entries ?? null, missedOlder: missed?.older ?? 0 }) };
}
