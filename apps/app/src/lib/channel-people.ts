import { allowsEveryone, EVERYONE, stationFields, type FlatAccount } from '@metro-labs/client/api/accounts';
import { stationLabel, supportedStation, type RecentSender } from '@metro-labs/client/api/attach';
import { chatLink, type SenderCard } from '@metro-labs/client/api/senders';
import type { Selection } from '@metro-labs/client/selection';
import { countWords } from './rule-sentence.js';

const sameId = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export const listed = (list: readonly string[], id: string): boolean => list.some((entry) => sameId(entry, id));

export const entriesOf = (allowlist: string[] | null): string[] => (allowlist ?? []).filter((entry) => entry !== EVERYONE);

type Writers = 'anyone' | 'some';

export const writersOf = (allowlist: string[] | null): Writers => (allowsEveryone(allowlist) ? 'anyone' : 'some');

export function withPerson(entries: string[], raw: string): string[] | null {
  const id = raw.trim();
  if (id === '' || listed(entries, id)) return null;
  return [...entries, id];
}

export const withoutPerson = (entries: string[], id: string): string[] => entries.filter((entry) => entry !== id);

export const keptApprovers = (entries: string[], approvers: string[]): string[] => approvers.filter((approver) => listed(entries, approver));

export const withApprover = (approvers: string[], id: string, approves: boolean): string[] =>
  approves ? (listed(approvers, id) ? approvers : [...approvers, id]) : approvers.filter((approver) => !sameId(approver, id));

export const isDomain = (entry: string): boolean => entry.startsWith('@') && entry.includes('.');

export interface Person {
  id: string;
  title: string;
  subtitle: string | null;
  avatar: string | null;
  approves: boolean | null;
  link: string | null;
}

interface PeopleInput {
  station: string;
  entries: string[];
  approvers: string[] | null;
  cards: SenderCard[];
  seen: RecentSender[];
  technical: boolean;
}

function subtitleOf(id: string, title: string, handle: string, technical: boolean): string | null {
  if (isDomain(id)) return `Anyone with an address at ${id.slice(1)}`;
  const parts = [handle, technical ? id : ''].filter((part) => part !== '' && part !== title);
  return parts.length === 0 ? null : parts.join(' · ');
}

const firstFilled = (...values: string[]): string => values.find((value) => value !== '') ?? '';

const linkOf = (station: string, id: string, handle: string): string | null => chatLink(station, id, handle === '' ? undefined : handle);

function personOf({ station, approvers, cards, seen, technical }: PeopleInput, id: string): Person {
  const card: SenderCard = cards.find((c) => sameId(c.id, id)) ?? { id };
  const handle = card.handle ?? '';
  const seenName = seen.find((s) => sameId(s.id, id))?.name ?? '';
  const title = firstFilled(card.name ?? '', seenName, handle, id);
  return { id, title, subtitle: subtitleOf(id, title, handle, technical), avatar: card.avatar ?? null, approves: approvers === null ? null : listed(approvers, id), link: linkOf(station, id, handle) };
}

export const peopleOf = (input: PeopleInput): Person[] => input.entries.map((id) => personOf(input, id));

export const suggestionsOf = (seen: RecentSender[], entries: string[]): RecentSender[] => seen.filter((sender) => !listed(entries, sender.id));

export function writersSummary(allowlist: string[] | null): string | null {
  if (allowlist === null) return null;
  if (allowsEveryone(allowlist)) return 'Anyone';
  const entries = entriesOf(allowlist);
  const domains = entries.filter(isDomain);
  const people = entries.length - domains.length;
  const parts = [people === 0 ? '' : countWords(people, 'person', 'people'), domains.length === 1 ? (domains[0] ?? '') : domains.length > 1 ? countWords(domains.length, 'domain', 'domains') : ''];
  return parts.filter((part) => part !== '').join(', ');
}

export function channelLine(label: string, allowlist: string[] | null): string {
  const who = writersSummary(allowlist);
  return who === null || who === '' ? label : `${label} · ${who} can write`;
}

export const channelTitle = (item: FlatAccount): string => stationFields(item.row).handle ?? item.row.id ?? stationLabel(item.station);

export const channelTarget = (project: string, item: FlatAccount): Selection =>
  item.row.id === null ? { kind: 'chats', project } : { kind: 'station', project, accountId: item.row.id };

export function channelSubtitle(item: FlatAccount): string {
  const label = stationLabel(item.station);
  if (!supportedStation(item.station)) return `${label} · No longer supported`;
  if (!item.row.enabled) return `${label} · Not receiving`;
  if (item.stale) return `${label} · Not responding`;
  const who = writersSummary(item.row.allowlist);
  return who === null || who === '' ? label : `${label} · ${who}`;
}

export const approverNames = (people: Person[]): string[] => people.filter((person) => person.approves === true).map((person) => person.title);

interface QuestionsGoTo {
  title: string;
  subtitle: string;
}

const possessive = (name: string): string => `${name}'s`;

export function questionsGoTo(approvers: string[], handle: string): QuestionsGoTo {
  const first = approvers[0];
  if (first === undefined) return { title: 'Only on Home', subtitle: 'Turn on Can approve for someone to get them in a private chat.' };
  const title = approvers.length === 1 ? `${possessive(first)} private chat` : approvers.length === 2 ? `${possessive(first)} or ${possessive(approvers[1] ?? '')} private chat` : 'A private chat with someone who can approve';
  const where = handle === '' ? '' : `With ${handle}. `;
  return { title, subtitle: `${where}${approvers.length > 1 ? 'Whoever wrote last. ' : ''}They also show on Home.` };
}
