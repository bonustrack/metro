import type { ChatPart } from '@metro-labs/core/chat';
import { parseId } from '@metro-labs/core/ids';
import { messagesOf, peopleOf, type ChatRow, type MessageRow, type Person } from '../db/chats.js';
import { messageView, senderOf, type MessageView } from './model.js';
import { keysOf, type ChatsDeps } from './read.js';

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

const clipped = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

const said = (parts: readonly ChatPart[]): string =>
  parts.flatMap((part) => (part.type === 'text' && part.note !== true && part.text.trim() !== '' ? [part.text.trim()] : part.type === 'file' ? [`[file: "${part.file.name}"]`] : [])).join('\n\n');

const callsOf = (parts: readonly ChatPart[]): ToolCall[] =>
  parts
    .flatMap((part) => (part.type === 'tool' && part.worker === undefined ? [{ name: part.name, input: clipped(part.input, INPUT_MAX), result: part.result === null ? null : clipped(part.result, RESULT_MAX) }] : []))
    .slice(0, CALLS_MAX);

const speakerOf = (view: MessageView, people: ReadonlyMap<string, Person>): string => {
  const { name } = senderOf(view.author === null ? undefined : people.get(view.author));
  return view.via === undefined ? name : `You, from another chat of yours, for ${name}`;
};

export function entryOf(view: MessageView, people: ReadonlyMap<string, Person>): HistoryEntry | null {
  if (view.role === 'user' && view.aside !== true) {
    const files = view.files.map((file) => `[file: "${file.name}"]`);
    const text = [view.text ?? '', ...files].filter((line) => line.trim() !== '').join('\n');
    return text === '' ? null : { role: 'person', name: speakerOf(view, people), text: clipped(text, TEXT_MAX), tools: [], calls: [] };
  }
  if (view.role !== 'assistant' || view.reply === null) return null;
  const text = said(view.reply.parts);
  const calls = callsOf(view.reply.parts);
  return text === '' && calls.length === 0 ? null : { role: 'agent', name: null, text: clipped(text, TEXT_MAX), tools: calls.map((call) => call.name), calls };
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

export async function chatHistory(deps: ChatsDeps, chat: ChatRow, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const db = deps.db();
  const before = parseId(input.before);
  const from = parseId(input.from);
  const rows = await messagesOf(db, chat.id);
  const end = before === null ? -1 : rows.findIndex((row) => row.id === before);
  const earlier = (end === -1 ? rows : rows.slice(0, end)).filter(spoken);
  const keys = keysOf(deps);
  const views = earlier.map((row) => messageView(keys, chat.owner, row));
  const people = new Map((await peopleOf(db, views.flatMap((view) => (view.author === null ? [] : [view.author])))).map((person) => [person.id, person]));
  const entries = views.map((view) => entryOf(view, people));
  const history = budgeted(entries.filter((entry): entry is HistoryEntry => entry !== null));
  const missed = from === null ? undefined : missedOf(earlier, entries, from, before);
  return { history: history.entries, older: history.older, ...(missed === undefined ? {} : { missed: missed?.entries ?? null, missedOlder: missed?.older ?? 0 }) };
}
