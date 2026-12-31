import { clip } from './chat.js';
import { isRecord } from './is-record.js';

export interface ChatMention {
  id: string;
  name: string;
}

export interface MentionSpan extends ChatMention {
  start: number;
  end: number;
}

export type HeardKind = 'heard' | 'agent' | 'metro';

export interface ChatAside {
  name: string;
  email: string | null;
  text: string;
  kind?: HeardKind;
  to?: string;
}

export const CHAT_MENTIONS_MAX = 20;
export const CHAT_ASIDES_MAX = 8;
export const ASIDE_TEXT_MAX = 2_000;
export const HEARD_MAX = 50;
export const HEARD_TEXT_MAX = 20_000;
const NAME_MAX = 120;
const EMAIL_MAX = 254;
const TO_MAX = 400;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const WORD = /[\p{L}\p{N}_]/u;
const SPACE = /\s/;

const oneLine = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

export function mentionNameOf(person: { name: string | null; email: string | null }): string | null {
  const name = oneLine(person.name) || oneLine(person.email);
  return name === '' || name.length > NAME_MAX ? null : name;
}

const opens = (text: string, at: number): boolean => at === 0 || SPACE.test(text[at - 1] ?? '');

const named = (text: string, at: number, name: string): boolean => {
  const end = at + 1 + name.length;
  return text.slice(at + 1, end).toLowerCase() === name.toLowerCase() && !WORD.test(text[end] ?? '');
};

export function mentionSpans(text: string, people: readonly ChatMention[]): MentionSpan[] {
  const known = people.filter((person) => person.name !== '').sort((a, b) => b.name.length - a.name.length);
  const spans: MentionSpan[] = [];
  let at = known.length === 0 ? -1 : text.indexOf('@');
  while (at !== -1) {
    const from = at;
    const hit = opens(text, from) ? known.find((person) => named(text, from, person.name)) : undefined;
    const end = hit === undefined ? from + 1 : from + 1 + hit.name.length;
    if (hit !== undefined) spans.push({ id: hit.id, name: hit.name, start: from, end });
    at = text.indexOf('@', end);
  }
  return spans;
}

export function mentionsIn(text: string, people: readonly ChatMention[]): ChatMention[] {
  const found = new Map<string, ChatMention>();
  for (const { id, name } of mentionSpans(text, people)) if (!found.has(id)) found.set(id, { id, name });
  return [...found.values()].slice(0, CHAT_MENTIONS_MAX);
}

export function isAside(text: string, people: readonly ChatMention[], agents: string | readonly string[]): boolean {
  const spans = mentionSpans(text, people);
  const first = spans[0];
  if (first === undefined || first.start !== text.length - text.trimStart().length) return false;
  const named = typeof agents === 'string' ? [agents] : agents;
  return spans.every((span) => !named.includes(span.id));
}

function mentionOf(raw: unknown): ChatMention | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !ID_RE.test(raw.id)) return null;
  const name = oneLine(raw.name);
  return name === '' || name.length > NAME_MAX ? null : { id: raw.id, name };
}

export const chatMentionsOf = (raw: unknown): ChatMention[] =>
  (Array.isArray(raw) ? raw.slice(0, CHAT_MENTIONS_MAX) : []).map(mentionOf).filter((mention): mention is ChatMention => mention !== null);

const KINDS: readonly unknown[] = ['heard', 'agent', 'metro'] satisfies HeardKind[];
const isKind = (value: unknown): value is HeardKind => KINDS.includes(value);

function heardAs(raw: Record<string, unknown>): Pick<ChatAside, 'kind' | 'to'> {
  if (!isKind(raw.kind)) return {};
  const to = clip(oneLine(raw.to), TO_MAX);
  return { kind: raw.kind, ...(to === '' ? {} : { to }) };
}

function asideOf(raw: unknown): ChatAside | null {
  if (!isRecord(raw) || typeof raw.text !== 'string' || raw.text.trim() === '') return null;
  const name = oneLine(raw.name);
  const email = oneLine(raw.email);
  if (name === '' || name.length > NAME_MAX || email.length > EMAIL_MAX) return null;
  const about = heardAs(raw);
  return { name, email: email === '' ? null : email, text: clip(raw.text, about.kind === undefined ? ASIDE_TEXT_MAX : HEARD_TEXT_MAX), ...about };
}

export function chatAsidesOf(raw: unknown): ChatAside[] {
  const all = (Array.isArray(raw) ? raw : []).slice(-HEARD_MAX - 1).map(asideOf).filter((aside): aside is ChatAside => aside !== null);
  const plain = all.filter((aside) => aside.kind === undefined);
  const kept = new Set(plain.slice(-CHAT_ASIDES_MAX));
  return all.filter((aside) => aside.kind !== undefined || kept.has(aside));
}

export function asidesOfContext(context: string): ChatAside[] {
  try {
    return chatAsidesOf(JSON.parse(context));
  } catch {
    return [];
  }
}
