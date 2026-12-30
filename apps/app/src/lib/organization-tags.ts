import type { ChatTagCount, ChatTagKind, ChatTagOptions } from '@metro-labs/core/chat-tags';

export interface TagGroup {
  kind: ChatTagKind;
  list: keyof ChatTagOptions;
  label: string;
  noun: string;
  placeholder: string;
  note: string;
  empty: string;
}

export const TAG_GROUPS: readonly TagGroup[] = [
  { kind: 'project', list: 'projects', label: 'Projects', noun: 'project', placeholder: 'Website', note: 'A project groups chats. Every count includes private chats.', empty: 'No project yet' },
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
