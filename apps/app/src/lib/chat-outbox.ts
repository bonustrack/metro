import { useSyncExternalStore } from 'react';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import type { SentModel } from '@metro-labs/core/chat';
import { pairFiles, type PickedFile } from './chat-files.js';
import { forgetPreviews, keepPreviews } from './chat-uploads.js';

const TMP = 'tmp_';
const EARLY_MS = 1_000;
const LATE_MS = 30_000;

export interface Outgoing {
  message: ChatMessage;
  sent: string | null;
}

export interface Draft {
  text: string;
  files: PickedFile[];
}

const NONE: readonly Outgoing[] = [];
const outbox = new Map<string, readonly Outgoing[]>();
const rowKeys = new Map<string, string>();
const listeners = new Set<() => void>();
let made = 0;

function change(chat: string, next: readonly Outgoing[]): void {
  if (next.length === 0) outbox.delete(chat);
  else outbox.set(chat, next);
  for (const listener of listeners) listener();
}

export const isOutgoing = (id: string): boolean => id.startsWith(TMP);

export const outgoingOf = (chat: string): readonly Outgoing[] => outbox.get(chat) ?? NONE;

export const rowKeyOf = (id: string): string => rowKeys.get(id) ?? id;

export function outgoingMessage(author: string | null, text: string, files: readonly PickedFile[], at: number, model: SentModel | null = null): ChatMessage {
  made += 1;
  const id = `${TMP}${String(made)}`;
  return {
    id,
    seq: 0,
    role: 'user',
    author,
    replyTo: null,
    answeredBy: null,
    at,
    text,
    files: files.map((file, index) => ({ id: `${id}_${String(index)}`, name: file.name, type: file.type, size: file.size })),
    model,
    reply: null,
    event: null,
  };
}

function addOutgoing(chat: string, message: ChatMessage): void {
  change(chat, [...outgoingOf(chat), { message, sent: null }]);
}

function markSent(chat: string, id: string, sent: string): void {
  rowKeys.set(sent, id);
  change(chat, outgoingOf(chat).map((item) => (item.message.id === id ? { ...item, sent } : item)));
}

function dropOutgoing(chat: string, id: string): void {
  change(chat, outgoingOf(chat).filter((item) => item.message.id !== id));
}

const landed = (item: Outgoing, ids: ReadonlySet<string>): boolean => item.sent !== null && ids.has(item.sent);

function sameMessage(tmp: ChatMessage, real: ChatMessage): boolean {
  if (real.role !== 'user' || real.via !== undefined || real.author !== tmp.author || real.text !== tmp.text || real.files.length !== tmp.files.length) return false;
  const elapsed = real.at - tmp.at;
  return elapsed >= -EARLY_MS && elapsed < LATE_MS;
}

function confirmedOf(messages: readonly ChatMessage[], outgoing: readonly Outgoing[]): Map<string, string> {
  const confirmed = new Map<string, string>();
  const claimed = new Set(outgoing.flatMap((item) => (item.sent === null ? [] : [item.sent])));
  const used = new Set<string>();
  for (const item of outgoing) {
    const { sent } = item;
    const real = messages.find((m) => !used.has(m.id) && (sent === null ? !claimed.has(m.id) && sameMessage(item.message, m) : m.id === sent));
    if (real === undefined) continue;
    used.add(real.id);
    confirmed.set(item.message.id, real.id);
  }
  return confirmed;
}

export function unsentIds(messages: readonly ChatMessage[], outgoing: readonly Outgoing[]): string[] {
  const confirmed = confirmedOf(messages, outgoing);
  return outgoing.flatMap((item) => {
    const real = confirmed.get(item.message.id);
    return item.sent === null && real !== undefined ? [real] : [];
  });
}

export interface OutboxView {
  messages: ChatMessage[];
  keyOf: (id: string) => string;
}

export function outboxView(messages: ChatMessage[], outgoing: readonly Outgoing[]): OutboxView {
  if (outgoing.length === 0) return { messages, keyOf: rowKeyOf };
  const confirmed = confirmedOf(messages, outgoing);
  const keys = new Map([...confirmed].map(([tmp, real]): [string, string] => [real, tmp]));
  const early = new Map(outgoing.flatMap((item): [string, ChatMessage][] => {
    const real = confirmed.get(item.message.id);
    return item.sent === null && real !== undefined ? [[real, item.message]] : [];
  }));
  const shown = messages.map((m) => {
    const tmp = early.get(m.id);
    return tmp === undefined ? m : { ...m, files: tmp.files };
  });
  return {
    messages: [...shown, ...outgoing.filter((item) => !confirmed.has(item.message.id)).map((item) => item.message)],
    keyOf: (id) => keys.get(id) ?? rowKeyOf(id),
  };
}

export function settleOutgoing(chat: string, messages: readonly ChatMessage[]): void {
  const ids = new Set(messages.map((m) => m.id));
  const done = outgoingOf(chat).filter((item) => landed(item, ids));
  if (done.length === 0) return;
  for (const item of done) forgetPreviews(item.message.files);
  change(chat, outgoingOf(chat).filter((item) => !done.includes(item)));
}

export async function sendOutgoing(chat: string, message: ChatMessage, picked: readonly PickedFile[], send: () => Promise<ChatMessage>): Promise<void> {
  keepPreviews(pairFiles(message.files, picked));
  addOutgoing(chat, message);
  try {
    markSent(chat, message.id, (await send()).id);
  } catch (err) {
    dropOutgoing(chat, message.id);
    forgetPreviews(message.files);
    throw err;
  }
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function useOutgoing(chat: string): readonly Outgoing[] {
  return useSyncExternalStore(
    subscribe,
    () => outgoingOf(chat),
  );
}

const draftEmpty = (draft: Draft): boolean => draft.text.trim() === '' && draft.files.length === 0;

const emptyDraft = (): Draft => ({ text: '', files: [] });

export interface DraftSend {
  keep: boolean;
  draft: Draft;
  current: () => Draft;
  put: (draft: Draft) => void;
  run: () => Promise<void>;
}

export async function sendDraft({ keep, draft, current, put, run }: DraftSend): Promise<void> {
  if (!keep) put(emptyDraft());
  try {
    await run();
  } catch (err) {
    if (!keep && draftEmpty(current())) put(draft);
    throw err;
  }
  if (keep) put(emptyDraft());
}
