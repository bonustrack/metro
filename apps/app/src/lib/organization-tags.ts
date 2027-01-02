import type { Member } from '@metro-labs/client/api/organization';
import type { ChatProjectCount, ChatTagCount, ChatTagKind, ChatTagOptions } from '@metro-labs/core/chat-tags';

export interface TagGroup {
  kind: ChatTagKind;
  list: keyof ChatTagOptions;
  label: string;
  noun: string;
  placeholder: string;
  note: string;
  empty: string;
}

export const PROJECT_GROUP: TagGroup = { kind: 'project', list: 'projects', label: 'Projects', noun: 'project', placeholder: 'Website', note: 'A project groups chats. Every count includes private chats.', empty: 'No project yet' };

export const TAG_GROUPS: readonly TagGroup[] = [
  { kind: 'status', list: 'statuses', label: 'Statuses', noun: 'status', placeholder: 'On hold', note: 'A status says how far a chat is.', empty: 'No status yet' },
  { kind: 'label', list: 'labels', label: 'Labels', noun: 'label', placeholder: 'bug', note: 'Labels sort chats any way you like. A chat can have several.', empty: 'No label yet' },
];

const FOLDED = 8;

export const chatCountWords = (count: number): string => (count === 0 ? 'No chats' : count === 1 ? '1 chat' : `${String(count)} chats`);

export const foldedTags = (rows: readonly ChatTagCount[], open: boolean): readonly ChatTagCount[] => (open || rows.length <= FOLDED + 1 ? rows : rows.slice(0, FOLDED));

export function deleteTagLines(group: TagGroup, row: ChatTagCount): string[] {
  if (row.chats === 0) return ['No chat uses it.'];
  return [`${chatCountWords(row.chats)} will have ${group.kind === 'label' ? 'this label removed' : `no ${group.noun}`}.`, 'The chats stay.'];
}

export const PROJECT_FILTERS = [{ value: 'all', label: 'All' }, { value: 'mine', label: 'Created by me' }, { value: 'others', label: 'Created by others' }] as const;
export type ProjectFilter = (typeof PROJECT_FILTERS)[number]['value'];

export const filterProjects = (rows: readonly ChatProjectCount[], filter: ProjectFilter, me: string): readonly ChatProjectCount[] =>
  filter === 'all' ? rows : rows.filter((row) => (row.createdBy === me) === (filter === 'mine'));

export function creatorLine(createdBy: string | null, me: string, members: readonly Pick<Member, 'userId' | 'name' | 'email'>[]): string | undefined {
  if (createdBy === null) return undefined;
  if (createdBy === me) return 'Created by you';
  const member = members.find((one) => one.userId === createdBy);
  const name = member?.name ?? member?.email ?? null;
  return name === null ? undefined : `Created by ${name}`;
}
