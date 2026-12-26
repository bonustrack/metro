import type { ChatFile } from '@metro-labs/core/chat';
import { FILE_NAME_HEADER, FILE_TYPE_HEADER } from '@metro-labs/core/chat-upload';
import { baseFromSegment, builtInDaemon } from '../auth/daemon.js';
import { isRecord } from '../read.js';
import type { ChatFileBody } from './chat-files.js';
import type { TurnChoice, TurnStart } from './chat-turns.js';
import { personName, type ChatMessage, type ChatPerson } from './chats.js';
import { call, JSON_HEADERS } from './client.js';

const CHAT_TICKET_HEADER = 'x-metro-chat-ticket';
const INPUT_MAX = 400;
const RESULT_MAX = 800;
const HISTORY_BYTES = 200_000;

export interface EphemeralTicket {
  renewal: string;
  chat: string;
  ticket: string;
  expiresAt: number;
}

export interface EphemeralHistoryCall {
  name: string;
  input: string;
  result: string | null;
}

export interface EphemeralHistoryItem {
  role: 'person' | 'agent';
  name: string | null;
  text: string;
  tools: string[];
  calls: EphemeralHistoryCall[];
}

export interface EphemeralTurnRequest {
  ticket: string;
  message: string;
  text: string;
  files?: readonly ChatFile[];
  history?: readonly EphemeralHistoryItem[];
  choice?: TurnChoice;
}

const unexpected = (): Error => new Error('metro.box sent an unexpected answer.');

export async function startEphemeralChat(agent: string, chat?: string, renewal?: string): Promise<EphemeralTicket> {
  const body = await call({
    method: 'POST',
    base: `${builtInDaemon()}/api/chats/ephemeral`,
    headers: JSON_HEADERS,
    body: JSON.stringify({ agent, chat, renewal }),
  });
  if (!isRecord(body) || typeof body.chat !== 'string' || typeof body.ticket !== 'string' || typeof body.expiresAt !== 'number') throw unexpected();
  if (typeof body.renewal !== 'string') throw unexpected();
  return { chat: body.chat, ticket: body.ticket, expiresAt: body.expiresAt, renewal: body.renewal };
}

export async function uploadEphemeralFile(host: string, message: string, file: ChatFile, ticket: string, body: ChatFileBody, signal: AbortSignal): Promise<void> {
  const base = `${baseFromSegment(host)}/api/chat/files/${encodeURIComponent(message)}/${encodeURIComponent(file.id)}`;
  await call({
    method: 'PUT',
    signal,
    base,
    headers: {
      [CHAT_TICKET_HEADER]: ticket,
      [FILE_NAME_HEADER]: encodeURIComponent(file.name),
      [FILE_TYPE_HEADER]: file.type,
      'content-type': 'application/octet-stream',
    },
    body,
  });
}

export async function sendEphemeralTurn(host: string, input: EphemeralTurnRequest, signal: AbortSignal): Promise<TurnStart> {
  const body = await call({
    method: 'POST',
    base: `${baseFromSegment(host)}/api/chat/turns`,
    signal,
    headers: JSON_HEADERS,
    body: JSON.stringify({
      ticket: input.ticket,
      message: input.message,
      text: input.text,
      ...(input.files === undefined || input.files.length === 0 ? {} : { files: input.files }),
      ...(input.history === undefined || input.history.length === 0 ? {} : { history: input.history }),
      ...(input.choice ?? {}),
    }),
  });
  if (!isRecord(body) || typeof body.turn !== 'string') throw unexpected();
  return { turn: body.turn, queued: body.queued === true };
}

export function closeEphemeralKeepalive(host: string, chat: string, ticket: string): void {
  const url = `${baseFromSegment(host)}/api/chat/ephemeral/${encodeURIComponent(chat)}/close`;
  fetch(url, { method: 'POST', keepalive: true, body: JSON.stringify({ ticket }) }).catch(() => undefined);
}

function assistantEntry(message: ChatMessage): EphemeralHistoryItem | null {
  const parts = message.reply?.parts ?? [];
  const texts: string[] = [];
  const tools: string[] = [];
  const calls: EphemeralHistoryCall[] = [];
  for (const part of parts) {
    if (part.type === 'text') texts.push(part.text);
    else if (part.type === 'tool') {
      tools.push(part.name);
      calls.push({ name: part.name, input: part.input.slice(0, INPUT_MAX), result: part.result === null ? null : part.result.slice(0, RESULT_MAX) });
    }
  }
  const text = texts.join('\n').trim();
  if (text === '' && tools.length === 0) return null;
  return { role: 'agent', name: null, text, tools, calls };
}

function newestOf(items: readonly EphemeralHistoryItem[]): EphemeralHistoryItem[] {
  const encoder = new TextEncoder();
  let left = HISTORY_BYTES;
  const first = items.findLastIndex((item) => {
    left -= encoder.encode(JSON.stringify(item)).length + 1;
    return left < 0;
  });
  return items.slice(first + 1);
}

export function ephemeralHistoryFrom(messages: readonly ChatMessage[], people: readonly ChatPerson[]): EphemeralHistoryItem[] {
  const byId = new Map(people.map((person) => [person.id, person] as const));
  const out: EphemeralHistoryItem[] = [];
  for (const message of messages) {
    if (message.role === 'user') {
      const text = (message.text ?? '').trim();
      const names = (message.files ?? []).map((file) => `[file: ${file.name}]`).join(' ');
      const combined = [text, names].filter((part) => part !== '').join('\n');
      if (combined !== '') out.push({ role: 'person', name: message.author === null ? null : personName(byId.get(message.author)), text: combined, tools: [], calls: [] });
    } else if (message.role === 'assistant') {
      const entry = assistantEntry(message);
      if (entry !== null) out.push(entry);
    }
  }
  return newestOf(out);
}
