import { isRecord } from './is-record.js';

export const CHAT_TAG_KINDS = ['project', 'status', 'label'] as const;
export type ChatTagKind = (typeof CHAT_TAG_KINDS)[number];

export const CHAT_TAG_MAX = 24;
export const CHAT_LABELS_MAX = 16;
export const CHAT_TAGS_PER_KIND_MAX = 200;

export interface ChatTags {
  project: string | null;
  status: string | null;
  labels: string[];
}

export interface ChatTagOptions {
  projects: string[];
  statuses: string[];
  labels: string[];
}

export interface ChatTagsChange {
  project?: string | null;
  status?: string | null;
  labels?: string[];
}

export interface TagMove {
  from: string | null;
  to: string | null;
}

export interface ChatTagsEvent {
  kind: 'tags';
  project?: TagMove;
  status?: TagMove;
  labels?: { added: string[]; removed: string[] };
}

export const DEFAULT_CHAT_STATUSES: readonly string[] = ['🎯 To-do', '🚧 In progress', '🔍 In review', '✅ Done'];

export type ChatGroupBy = ChatTagKind | null;

export interface ChatListView {
  groupBy: ChatGroupBy;
}

export const NO_CHAT_LIST_VIEW: ChatListView = { groupBy: null };

export const isChatGroupBy = (raw: unknown): raw is ChatGroupBy => raw === null || CHAT_TAG_KINDS.some((kind) => kind === raw);

export const chatListViewOf = (raw: unknown): ChatListView => (isRecord(raw) && isChatGroupBy(raw.groupBy) ? { groupBy: raw.groupBy } : NO_CHAT_LIST_VIEW);

export const NO_CHAT_TAGS: ChatTags = { project: null, status: null, labels: [] };
export const NO_TAG_OPTIONS: ChatTagOptions = { projects: [], statuses: [], labels: [] };

export function cleanChatTag(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const text = raw.replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(text).slice(0, CHAT_TAG_MAX).join('').trim();
}

export const tagKey = (name: string): string => name.toLowerCase();

export const sameTag = (a: string | null, b: string | null): boolean => (a === null || b === null ? a === b : tagKey(a) === tagKey(b));

export const hasTag = (list: readonly string[], name: string): boolean => list.some((item) => tagKey(item) === tagKey(name));

export function uniqueTags(list: readonly string[]): string[] {
  const out: string[] = [];
  for (const item of list) if (!hasTag(out, item)) out.push(item);
  return out;
}

const plainKey = (name: string): string => tagKey(name.replace(/^[^\p{L}\p{N}]+/u, ''));

export function knownTag(list: readonly string[], name: string): string | null {
  const plain = (item: string): boolean => plainKey(item) !== '' && plainKey(item) === tagKey(name);
  return list.find((item) => sameTag(item, name)) ?? list.find(plain) ?? null;
}

export function withDefaultStatuses(stored: readonly string[]): string[] {
  const first = DEFAULT_CHAT_STATUSES.map((name) => stored.find((item) => sameTag(item, name)) ?? name);
  return uniqueTags([...first, ...stored]).slice(0, CHAT_TAGS_PER_KIND_MAX);
}

function namesOf(raw: unknown, max: number): string[] | null {
  if (!Array.isArray(raw) || raw.length > max) return null;
  const names = raw.map(cleanChatTag);
  return names.includes('') ? null : uniqueTags(names);
}

const oneOf = (raw: unknown): string | null => (raw === null ? null : cleanChatTag(raw) || null);

const isOne = (raw: unknown): boolean => raw === null || typeof raw === 'string';

export function chatTagsOf(raw: unknown): ChatTags {
  if (!isRecord(raw)) return NO_CHAT_TAGS;
  return { project: oneOf(raw.project ?? null), status: oneOf(raw.status ?? null), labels: namesOf(raw.labels, CHAT_LABELS_MAX) ?? [] };
}

export function chatTagOptionsOf(raw: unknown): ChatTagOptions {
  if (!isRecord(raw)) return NO_TAG_OPTIONS;
  const list = (value: unknown): string[] => namesOf(value, CHAT_TAGS_PER_KIND_MAX) ?? [];
  return { projects: list(raw.projects), statuses: list(raw.statuses), labels: list(raw.labels) };
}

export function chatTagsChangeOf(raw: unknown): ChatTagsChange | null {
  if (!isRecord(raw)) return null;
  const change: ChatTagsChange = {};
  for (const field of ['project', 'status'] as const) {
    const value = raw[field];
    if (value === undefined) continue;
    if (!isOne(value)) return null;
    change[field] = oneOf(value);
  }
  if (raw.labels !== undefined) {
    const labels = namesOf(raw.labels, CHAT_LABELS_MAX);
    if (labels === null) return null;
    change.labels = labels;
  }
  return change;
}

function eventOf(project: TagMove | undefined, status: TagMove | undefined, labels: ChatTagsEvent['labels']): ChatTagsEvent | null {
  const event: ChatTagsEvent = { kind: 'tags' };
  if (project !== undefined) event.project = project;
  if (status !== undefined) event.status = status;
  if (labels !== undefined) event.labels = labels;
  return Object.keys(event).length === 1 ? null : event;
}

export function tagsEventOf(before: ChatTags, after: ChatTags): ChatTagsEvent | null {
  const added = after.labels.filter((label) => !hasTag(before.labels, label));
  const removed = before.labels.filter((label) => !hasTag(after.labels, label));
  return eventOf(
    sameTag(before.project, after.project) ? undefined : { from: before.project, to: after.project },
    sameTag(before.status, after.status) ? undefined : { from: before.status, to: after.status },
    added.length + removed.length === 0 ? undefined : { added, removed },
  );
}

function moveOf(raw: unknown): TagMove | null {
  if (!isRecord(raw) || !isOne(raw.from ?? null) || !isOne(raw.to ?? null)) return null;
  const move = { from: oneOf(raw.from ?? null), to: oneOf(raw.to ?? null) };
  return sameTag(move.from, move.to) ? null : move;
}

function labelMovesOf(raw: unknown): NonNullable<ChatTagsEvent['labels']> | null {
  if (!isRecord(raw)) return null;
  const added = namesOf(raw.added, CHAT_LABELS_MAX);
  const removed = namesOf(raw.removed, CHAT_LABELS_MAX);
  return added === null || removed === null || added.length + removed.length === 0 ? null : { added, removed };
}

const optional = <T>(raw: unknown, parse: (raw: unknown) => T | null): T | null | undefined => (raw === undefined ? undefined : parse(raw));

export function chatTagsEventOf(raw: Record<string, unknown>): ChatTagsEvent | null {
  const project = optional(raw.project, moveOf);
  const status = optional(raw.status, moveOf);
  const labels = optional(raw.labels, labelMovesOf);
  if (project === null || status === null || labels === null) return null;
  return eventOf(project, status, labels);
}
