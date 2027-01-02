import { isRecord } from './is-record.js';

export type ChatTagKind = 'project' | 'status' | 'label';

export const CHAT_PRIORITIES = ['Urgent', 'High', 'Medium', 'Low'] as const;
export type ChatPriority = (typeof CHAT_PRIORITIES)[number];

export const CHAT_FIELD_KINDS = ['project', 'status', 'priority', 'label'] as const;
export type ChatFieldKind = (typeof CHAT_FIELD_KINDS)[number];

export const CHAT_TAG_MAX = 24;
export const CHAT_LABELS_MAX = 16;
export const CHAT_TAGS_PER_KIND_MAX = 200;
export const CHATS_LISTED_MAX = 200;

export interface ChatTags {
  project: string | null;
  status: string | null;
  priority: ChatPriority | null;
  labels: string[];
}

export interface ChatTagOptions {
  projects: string[];
  statuses: string[];
  labels: string[];
}

export interface ChatTagCount {
  name: string;
  chats: number;
}

export interface ChatProjectCount extends ChatTagCount {
  createdBy: string | null;
}

export interface ChatTagUsage extends Record<keyof ChatTagOptions, ChatTagCount[]> {
  projects: ChatProjectCount[];
}

export interface ChatTagsChange {
  project?: string | null;
  status?: string | null;
  priority?: ChatPriority | null;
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
  priority?: TagMove;
  labels?: { added: string[]; removed: string[] };
}

export const DEFAULT_CHAT_STATUSES: readonly string[] = ['🎯 To-do', '🚧 In progress', '🔍 In review', '✅ Done'];

export type ChatGroupBy = ChatFieldKind | null;

export const CHAT_SORT_KEYS = ['status', 'created', 'updated', 'priority'] as const;
export type ChatSortBy = (typeof CHAT_SORT_KEYS)[number];

export const CHAT_SORT_DIRECTIONS = ['asc', 'desc'] as const;
export type ChatSortDirection = (typeof CHAT_SORT_DIRECTIONS)[number];

export interface ChatSort {
  by: ChatSortBy;
  direction: ChatSortDirection;
}

export const DEFAULT_CHAT_SORT: ChatSort = { by: 'updated', direction: 'desc' };

export function chatSortOf(raw: unknown): ChatSort | null {
  if (!isRecord(raw)) return null;
  const by = CHAT_SORT_KEYS.find((key) => key === raw.by);
  const direction = CHAT_SORT_DIRECTIONS.find((known) => known === raw.direction);
  return by === undefined || direction === undefined ? null : { by, direction };
}

export type ChatSectionKey = string | null;

export type ChatSectionOrders = Record<ChatFieldKind, ChatSectionKey[]>;

export const NO_SECTION_ORDERS: ChatSectionOrders = { project: [], label: [], status: [], priority: [] };

export const CHAT_ACTIVITY_WINDOWS = ['1d', '3d', '7d', '30d'] as const;
export const CHAT_FILTER_FIELDS = ['member', ...CHAT_FIELD_KINDS, 'has'] as const;
export type ChatFilterField = (typeof CHAT_FILTER_FIELDS)[number] | 'activity';

export interface ChatFilter {
  field: ChatFilterField;
  value: string;
  exclude?: boolean;
}

export const CHAT_LIST_FIELDS = ['members', 'project', 'status', 'labels', 'priority', 'avatar', 'lastMessage'] as const;
export type ChatListField = (typeof CHAT_LIST_FIELDS)[number];

export interface ChatBoardView {
  on: boolean;
  columnBy: ChatFieldKind;
  sort: ChatSort;
  filters?: ChatFilter[];
  fields?: ChatListField[];
}

export interface ChatListView {
  board?: ChatBoardView;
  filters?: ChatFilter[];
  fields?: ChatListField[];
  groupBy: ChatGroupBy;
  sort: ChatSort;
  agents: string[];
  sections: ChatSectionOrders;
}

export const NO_CHAT_LIST_VIEW: ChatListView = { groupBy: null, sort: DEFAULT_CHAT_SORT, agents: [], sections: NO_SECTION_ORDERS };

export const DEFAULT_CHAT_BOARD: ChatBoardView = { on: false, columnBy: 'status', sort: DEFAULT_CHAT_SORT };

export const AGENT_ORDER_MAX = 200;

const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function agentOrderOf(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > AGENT_ORDER_MAX) return null;
  const ids = raw.filter((id): id is string => typeof id === 'string' && AGENT_ID.test(id));
  return ids.length === raw.length && new Set(ids).size === ids.length ? ids : null;
}

export const SECTION_ORDER_MAX = CHAT_TAGS_PER_KIND_MAX + 1;

const SECTION_KEY_MAX = 4 * CHAT_TAG_MAX;

const isSectionKey = (raw: unknown): raw is ChatSectionKey => raw === null || (typeof raw === 'string' && raw.length > 0 && raw.length <= SECTION_KEY_MAX && !/\p{Cc}/u.test(raw));

function sectionOrderOf(raw: unknown): ChatSectionKey[] | null {
  if (!Array.isArray(raw) || raw.length > SECTION_ORDER_MAX) return null;
  const keys = raw.filter(isSectionKey);
  return keys.length === raw.length && new Set(keys).size === keys.length ? keys : null;
}

export function sectionOrdersOf(raw: unknown): Partial<ChatSectionOrders> | null {
  if (!isRecord(raw)) return null;
  const orders: Partial<ChatSectionOrders> = {};
  for (const kind of CHAT_FIELD_KINDS) {
    if (raw[kind] === undefined) continue;
    const order = sectionOrderOf(raw[kind]);
    if (order === null) return null;
    orders[kind] = order;
  }
  return orders;
}

export function savedSectionOrders(raw: unknown): ChatSectionOrders {
  const saved = isRecord(raw) ? raw : {};
  const order = (kind: ChatFieldKind): ChatSectionKey[] => sectionOrderOf(saved[kind]) ?? [];
  return { project: order('project'), label: order('label'), status: order('status'), priority: order('priority') };
}

export const isChatGroupBy = (raw: unknown): raw is ChatGroupBy => raw === null || CHAT_FIELD_KINDS.some((kind) => kind === raw);

export const CHAT_FILTER_MAX = 200;

function validFilter(field: ChatFilterField, value: string, exclude: boolean): boolean {
  if (field === 'activity') return !exclude && CHAT_ACTIVITY_WINDOWS.some((window) => window === value);
  if (field === 'has') return !exclude && (value === 'label' || value === 'draft');
  if (field === 'member') return /^(user|agent):[A-Za-z0-9_-]{1,96}$/.test(value);
  if (field === 'priority') return CHAT_PRIORITIES.some((priority) => priority === value);
  return value !== '' && cleanChatTag(value) === value;
}

function filterOf(raw: unknown): ChatFilter | null {
  if (!isRecord(raw) || typeof raw.value !== 'string' || (raw.exclude !== undefined && typeof raw.exclude !== 'boolean')) return null;
  const field = raw.field === 'activity' ? 'activity' : CHAT_FILTER_FIELDS.find((key) => key === raw.field);
  const exclude = raw.exclude === true;
  if (field === undefined || !validFilter(field, raw.value, exclude)) return null;
  return { field, value: raw.value, ...(exclude ? { exclude } : {}) };
}

export const filterKey = (field: ChatFilterField, value: string): string => field === 'member' ? value : tagKey(value);

export function chatFiltersOf(raw: unknown): ChatFilter[] | null {
  if (!Array.isArray(raw) || raw.length > CHAT_FILTER_MAX) return null;
  const seen = new Set<string>();
  const filters: ChatFilter[] = [];
  for (const item of raw) {
    const filter = filterOf(item);
    if (filter === null) return null;
    const key = filter.field === 'activity' ? 'activity' : `${filter.field}:${filterKey(filter.field, filter.value)}`;
    if (seen.has(key)) return null;
    seen.add(key);
    filters.push(filter);
  }
  return filters;
}

export function savedChatFilters(raw: unknown): Pick<ChatListView, 'filters'> {
  const filters = isRecord(raw) ? chatFiltersOf(raw.filters) : null;
  return filters === null || filters.length === 0 ? {} : { filters };
}

export function chatFieldsOf(raw: unknown): ChatListField[] | null {
  if (!Array.isArray(raw) || raw.length > CHAT_LIST_FIELDS.length) return null;
  const seen = new Set<ChatListField>();
  const fields: ChatListField[] = [];
  for (const item of raw) {
    const field = CHAT_LIST_FIELDS.find((known) => known === item);
    if (field === undefined || seen.has(field)) return null;
    seen.add(field);
    fields.push(field);
  }
  return fields;
}

export function savedChatFields(raw: unknown): Pick<ChatListView, 'fields'> {
  const fields = isRecord(raw) ? chatFieldsOf(raw.fields) : null;
  return fields === null || fields.length === 0 ? {} : { fields };
}

export function chatBoardOf(raw: unknown): ChatBoardView | null {
  if (!isRecord(raw) || typeof raw.on !== 'boolean') return null;
  const columnBy = CHAT_FIELD_KINDS.find((kind) => kind === raw.columnBy);
  const sort = chatSortOf(raw.sort);
  if (columnBy === undefined || sort === null || optional(raw.filters, chatFiltersOf) === null || optional(raw.fields, chatFieldsOf) === null) return null;
  return { on: raw.on, columnBy, sort, ...savedChatFilters(raw), ...savedChatFields(raw) };
}

export function savedChatBoard(raw: unknown): Pick<ChatListView, 'board'> {
  const board = isRecord(raw) ? chatBoardOf(raw.board) : null;
  return board === null ? {} : { board };
}

export const chatListViewOf = (raw: unknown): ChatListView =>
  isRecord(raw) && isChatGroupBy(raw.groupBy)
    ? { groupBy: raw.groupBy, sort: chatSortOf(raw.sort) ?? DEFAULT_CHAT_SORT, agents: agentOrderOf(raw.agents) ?? [], sections: savedSectionOrders(raw.sections), ...savedChatFilters(raw), ...savedChatFields(raw), ...savedChatBoard(raw) }
    : NO_CHAT_LIST_VIEW;

export const NO_CHAT_TAGS: ChatTags = { project: null, status: null, priority: null, labels: [] };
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

export const chatPriorityOf = (raw: unknown): ChatPriority | null => (typeof raw === 'string' ? (CHAT_PRIORITIES.find((priority) => tagKey(priority) === tagKey(raw.trim())) ?? null) : null);

export function chatTagsOf(raw: unknown): ChatTags {
  if (!isRecord(raw)) return NO_CHAT_TAGS;
  return { project: oneOf(raw.project ?? null), status: oneOf(raw.status ?? null), priority: chatPriorityOf(raw.priority), labels: namesOf(raw.labels, CHAT_LABELS_MAX) ?? [] };
}

export function chatTagOptionsOf(raw: unknown): ChatTagOptions {
  if (!isRecord(raw)) return NO_TAG_OPTIONS;
  const list = (value: unknown): string[] => namesOf(value, CHAT_TAGS_PER_KIND_MAX) ?? [];
  return { projects: list(raw.projects), statuses: list(raw.statuses), labels: list(raw.labels) };
}

export function chatTagUsageOf(raw: unknown): ChatTagUsage | null {
  if (!isRecord(raw)) return null;
  const counted = (row: unknown): ChatTagCount[] => {
    const name = isRecord(row) ? cleanChatTag(row.name) : '';
    return isRecord(row) && name !== '' && typeof row.chats === 'number' ? [{ name, chats: row.chats }] : [];
  };
  const list = (value: unknown): ChatTagCount[] => (Array.isArray(value) ? value : []).flatMap(counted);
  const projects = (Array.isArray(raw.projects) ? raw.projects : []).flatMap((row: unknown): ChatProjectCount[] =>
    counted(row).map((one) => ({ ...one, createdBy: isRecord(row) && typeof row.createdBy === 'string' ? row.createdBy : null })));
  return [raw.projects, raw.statuses, raw.labels].every(Array.isArray) ? { projects, statuses: list(raw.statuses), labels: list(raw.labels) } : null;
}

export const isTagName = (raw: unknown): raw is string => typeof raw === 'string' && Array.from(raw.trim()).length <= CHAT_TAG_MAX && cleanChatTag(raw) !== '';

export function chatTagsChangeOf(raw: unknown): ChatTagsChange | null {
  if (!isRecord(raw)) return null;
  const change: ChatTagsChange = {};
  for (const field of ['project', 'status'] as const) {
    const value = raw[field];
    if (value === undefined) continue;
    if (!isOne(value)) return null;
    change[field] = oneOf(value);
  }
  if (raw.priority !== undefined) {
    const priority = chatPriorityOf(raw.priority);
    if (raw.priority !== null && priority === null) return null;
    change.priority = priority;
  }
  if (raw.labels !== undefined) {
    const labels = namesOf(raw.labels, CHAT_LABELS_MAX);
    if (labels === null) return null;
    change.labels = labels;
  }
  return change;
}

function eventOf(moves: Omit<ChatTagsEvent, 'kind'>): ChatTagsEvent | null {
  const event: ChatTagsEvent = { kind: 'tags' };
  if (moves.project !== undefined) event.project = moves.project;
  if (moves.status !== undefined) event.status = moves.status;
  if (moves.priority !== undefined) event.priority = moves.priority;
  if (moves.labels !== undefined) event.labels = moves.labels;
  return Object.keys(event).length === 1 ? null : event;
}

const moved = (from: string | null, to: string | null): TagMove | undefined => (sameTag(from, to) ? undefined : { from, to });

export function tagsEventOf(before: ChatTags, after: ChatTags): ChatTagsEvent | null {
  const added = after.labels.filter((label) => !hasTag(before.labels, label));
  const removed = before.labels.filter((label) => !hasTag(after.labels, label));
  return eventOf({
    project: moved(before.project, after.project),
    status: moved(before.status, after.status),
    priority: moved(before.priority, after.priority),
    labels: added.length + removed.length === 0 ? undefined : { added, removed },
  });
}

function moveOf(raw: unknown): TagMove | null {
  if (!isRecord(raw) || !isOne(raw.from ?? null) || !isOne(raw.to ?? null)) return null;
  const move = { from: oneOf(raw.from ?? null), to: oneOf(raw.to ?? null) };
  return sameTag(move.from, move.to) ? null : move;
}

function priorityMoveOf(raw: unknown): TagMove | null {
  const move = moveOf(raw);
  const known = (value: string | null): boolean => value === null || chatPriorityOf(value) === value;
  return move !== null && known(move.from) && known(move.to) ? move : null;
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
  const priority = optional(raw.priority, priorityMoveOf);
  const labels = optional(raw.labels, labelMovesOf);
  if (project === null || status === null || priority === null || labels === null) return null;
  return eventOf({ project, status, priority, labels });
}
