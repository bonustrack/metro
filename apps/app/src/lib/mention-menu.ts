import { chatLinkSpans } from '@metro-labs/core/chat-links';
import { mentionNameOf, mentionSpans, type ChatMention } from '@metro-labs/core/chat-mentions';
import type { Chat, ChatPerson } from '@metro-labs/client/api/chats';
import type { Inserted, Span } from './skill-menu.js';

export interface MentionChoice extends ChatMention {
  seed: string;
  picture: string | null;
}

export interface MentionQuery {
  range: Span;
  typed: string;
}

export const MENTION_ROWS = 6;
export const MENTION_HREF = 'mention:';

const TRIGGER = /(^|\s)@(\S*)$/;
const WORD_BREAK = /[\s._@-]+/;
const CODE = /```[\s\S]*?(?:```|$)|`[^`\n]*`/g;
const SPECIAL = /[\\`*_{}[\]()#+\-.!|<>~]/g;

export function mentionQuery(text: string, caret: number): MentionQuery | null {
  const at = Math.min(Math.max(caret, 0), text.length);
  const typed = TRIGGER.exec(text.slice(0, at))?.[2];
  return typed === undefined ? null : { range: { start: at - typed.length - 1, end: at }, typed };
}

export const mentionKey = (query: MentionQuery | null): string => (query === null ? '' : `${String(query.range.start)}:${query.typed}`);

function tier(name: string, wanted: string): number {
  const lower = name.toLowerCase();
  if (lower.split(WORD_BREAK).some((word) => word.startsWith(wanted))) return 0;
  return lower.includes(wanted) ? 1 : -1;
}

export function matchPeople<T extends { name: string }>(people: readonly T[], typed: string, limit = MENTION_ROWS): T[] {
  const wanted = typed.toLowerCase();
  if (wanted === '') return people.slice(0, limit);
  const tiers: T[][] = [[], []];
  for (const person of people) tiers[tier(person.name, wanted)]?.push(person);
  return tiers.flat().slice(0, limit);
}

export function insertMention(text: string, range: Span, name: string): Inserted {
  const head = `${text.slice(0, range.start)}@${name}`;
  const tail = text.slice(range.end);
  return { text: `${head}${tail.startsWith(' ') ? '' : ' '}${tail}`, caret: head.length + 1 };
}

export function activeMention(matches: readonly { id: string }[], key: string, active: { key: string; id: string }): number {
  if (active.key !== key) return 0;
  return Math.max(0, matches.findIndex((person) => person.id === active.id));
}

export function codeSpans(text: string): Span[] {
  return [...text.matchAll(CODE)].map((found) => ({ start: found.index, end: found.index + found[0].length }));
}

export const fixedSpans = (text: string): Span[] => [...codeSpans(text), ...chatLinkSpans(text)];

export const inCode = (code: readonly Span[], at: number): boolean => code.some((block) => at >= block.start && at < block.end);

export const plainMarkdown = (text: string): string => text.replace(SPECIAL, '\\$&');

export function mentionMarkdown(text: string, mentions: readonly ChatMention[]): string {
  if (mentions.length === 0) return text;
  const code = fixedSpans(text);
  const spans = mentionSpans(text, mentions).filter((span) => !inCode(code, span.start));
  let out = '';
  let at = 0;
  for (const span of spans) {
    out += `${text.slice(at, span.start)}[@${plainMarkdown(text.slice(span.start + 1, span.end))}](${MENTION_HREF}${span.id})`;
    at = span.end;
  }
  return out + text.slice(at);
}

interface Named {
  id: string;
  name: string | null;
  email: string | null;
  picture: string | null;
}

export interface MentionSources {
  chat: Pick<Chat, 'agent' | 'createdBy' | 'shared' | 'members' | 'guests'>;
  people: readonly ChatPerson[];
  organization: readonly Named[] | null;
  agent: { name: string | null; seed: string; avatar: string | null };
  agents?: readonly { id: string; name: string; seed: string; avatar: string | null }[];
  me: string | null;
}

const choiceOf = (person: Named, seed = person.id): MentionChoice[] => {
  const name = mentionNameOf(person);
  return name === null ? [] : [{ id: person.id, name, seed, picture: person.picture }];
};

export function mentionChoices({ chat, people, organization, agent, agents = [], me }: MentionSources): MentionChoice[] {
  const inChat = new Set([chat.createdBy, ...chat.members]);
  const known = chat.shared === 'organization' ? (organization ?? people) : people.filter((person) => inChat.has(person.id));
  const roster = new Map<string, Named>(known.map((person) => [person.id, person]));
  for (const guest of chat.guests) {
    const person = people.find((candidate) => candidate.id === guest.id);
    roster.set(guest.id, person ?? { id: guest.id, email: guest.email, name: null, picture: null });
  }
  const others = [...roster.values()].filter((person) => person.id !== me).flatMap((person) => choiceOf(person));
  const more = agents.flatMap(({ id, name, seed, avatar }) => choiceOf({ id, name, email: null, picture: avatar }, seed));
  return [...choiceOf({ id: chat.agent, name: agent.name, email: null, picture: agent.avatar }, agent.seed), ...more, ...others];
}
