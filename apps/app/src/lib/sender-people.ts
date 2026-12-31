import { EVERYONE } from '@metro-labs/client/api/connector-events';
import type { SenderCard } from '@metro-labs/client/api/senders';

const sameId = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export const entriesOf = (senders: string[]): string[] => senders.filter((entry) => entry !== EVERYONE);

export function withPerson(entries: string[], raw: string): string[] | null {
  const id = raw.trim();
  if (id === '' || entries.some((entry) => sameId(entry, id))) return null;
  return [...entries, id];
}

export const withoutPerson = (entries: string[], id: string): string[] => entries.filter((entry) => entry !== id);

export const isDomain = (entry: string): boolean => entry.startsWith('@') && entry.includes('.');

export interface Person {
  id: string;
  title: string;
  subtitle: string | null;
  avatar: string | null;
}

function subtitleOf(id: string, title: string, handle: string): string | null {
  if (isDomain(id)) return `Anyone with an address at ${id.slice(1)}`;
  const parts = [handle, id].filter((part) => part !== '' && part !== title);
  return parts.length === 0 ? null : parts.join(' · ');
}

const firstFilled = (...values: string[]): string => values.find((value) => value !== '') ?? '';

function personOf(cards: SenderCard[], id: string): Person {
  const card: SenderCard = cards.find((c) => sameId(c.id, id)) ?? { id };
  const handle = card.handle ?? '';
  const title = firstFilled(card.name ?? '', handle, id);
  return { id, title, subtitle: subtitleOf(id, title, handle), avatar: card.avatar ?? null };
}

export const senderPeople = (senders: string[], cards: SenderCard[]): Person[] => entriesOf(senders).map((id) => personOf(cards, id));
