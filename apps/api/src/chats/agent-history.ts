import type { ChatPart } from '@metro-labs/core/chat';
import { parseId } from '@metro-labs/core/ids';
import { messagesOf, peopleOf, type ChatRow, type Person } from '../db/chats.js';
import { messageView, senderOf, type MessageView } from './model.js';
import { keysOf, type ChatsDeps } from './read.js';

const HISTORY_MAX = 40;
const TEXT_MAX = 4_000;
const TOOLS_MAX = 30;

interface HistoryEntry {
  role: 'person' | 'agent';
  name: string | null;
  text: string;
  tools: string[];
}

const clipped = (text: string): string => (text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}…` : text);

const said = (parts: readonly ChatPart[]): string =>
  parts.flatMap((part) => (part.type === 'text' && part.note !== true && part.text.trim() !== '' ? [part.text.trim()] : part.type === 'file' ? [`[file: "${part.file.name}"]`] : [])).join('\n\n');

function entryOf(view: MessageView, people: ReadonlyMap<string, Person>): HistoryEntry | null {
  if (view.role === 'user' && view.aside !== true) {
    const files = view.files.map((file) => `[file: "${file.name}"]`);
    const text = [view.text ?? '', ...files].filter((line) => line.trim() !== '').join('\n');
    return text === '' ? null : { role: 'person', name: senderOf(view.author === null ? undefined : people.get(view.author)).name, text: clipped(text), tools: [] };
  }
  if (view.role !== 'assistant' || view.reply === null) return null;
  const text = said(view.reply.parts);
  const tools = view.reply.parts.flatMap((part) => (part.type === 'tool' ? [part.name] : [])).slice(0, TOOLS_MAX);
  return text === '' && tools.length === 0 ? null : { role: 'agent', name: null, text: clipped(text), tools };
}

export async function chatHistory(deps: ChatsDeps, chat: ChatRow, input: Record<string, unknown>): Promise<{ history: HistoryEntry[] }> {
  const db = deps.db();
  const before = parseId(input.before);
  const rows = await messagesOf(db, chat.id);
  const end = before === null ? -1 : rows.findIndex((row) => row.id === before);
  const kept = (end === -1 ? rows : rows.slice(0, end)).filter((row) => row.role === 'user' || row.role === 'assistant').slice(-HISTORY_MAX);
  const keys = keysOf(deps);
  const views = kept.map((row) => messageView(keys, chat.owner, row));
  const people = new Map((await peopleOf(db, views.flatMap((view) => (view.author === null ? [] : [view.author])))).map((person) => [person.id, person]));
  return { history: views.map((view) => entryOf(view, people)).filter((entry): entry is HistoryEntry => entry !== null) };
}
