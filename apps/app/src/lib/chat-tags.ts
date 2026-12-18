import type { ChatAccess } from '@metro-labs/client/api/chats';
import { CHAT_FIELD_KINDS, CHAT_PRIORITIES, chatPriorityOf, cleanChatTag, hasTag, knownTag, tagKey, uniqueTags, type ChatFieldKind, type ChatTagOptions, type ChatTags, type ChatTagsChange, type ChatTagsEvent, type TagMove } from '@metro-labs/core/chat-tags';

export interface TagField {
  label: string;
  noun: string;
  empty: string;
  list: keyof ChatTagOptions | 'priority';
}

export const TAG_FIELDS: Record<ChatFieldKind, TagField> = {
  project: { label: 'Project', noun: 'project', empty: 'No project yet', list: 'projects' },
  status: { label: 'Status', noun: 'status', empty: 'No status yet', list: 'statuses' },
  priority: { label: 'Priority', noun: 'priority', empty: 'No priority yet', list: 'priority' },
  label: { label: 'Labels', noun: 'label', empty: 'No labels yet', list: 'labels' },
};

export const TAG_SECTIONS: readonly ChatFieldKind[] = CHAT_FIELD_KINDS;

interface TagEditing {
  pen: string;
  value: string;
}

export function tagEditing(access: ChatAccess, kind: ChatFieldKind, picked: readonly string[]): TagEditing | null {
  if (access === 'read') return null;
  const noun = TAG_FIELDS[kind].noun;
  const change = `Change the ${kind === 'label' ? 'labels' : noun}`;
  return { pen: `Edit ${noun}`, value: picked.length === 0 ? change : `${change}, now ${picked.join(', ')}` };
}

export function tagNames(options: ChatTagOptions, kind: ChatFieldKind): readonly string[] {
  const list = TAG_FIELDS[kind].list;
  return list === 'priority' ? CHAT_PRIORITIES : options[list];
}

export const pickedOf = (tags: ChatTags, kind: ChatFieldKind): string[] => {
  if (kind === 'label') return tags.labels;
  const value = tags[kind];
  return value === null ? [] : [value];
};

export function tagChange(kind: ChatFieldKind, picked: readonly string[]): ChatTagsChange {
  if (kind === 'label') return { labels: [...picked] };
  if (kind === 'priority') return { priority: chatPriorityOf(picked[0]) };
  return { [kind]: picked[0] ?? null };
}

export const toggledTag = (picked: readonly string[], name: string): string[] => (hasTag(picked, name) ? picked.filter((one) => tagKey(one) !== tagKey(name)) : [...picked, name]);

export const sameTags = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((one) => hasTag(b, one));

export interface TagSearch {
  shown: string[];
  typed: string;
  exact: string | null;
  creatable: boolean;
}

export function tagSearch(query: string, options: readonly string[], picked: readonly string[]): TagSearch {
  const all = uniqueTags([...options, ...picked]);
  const typed = cleanChatTag(query);
  const exact = typed === '' ? null : knownTag(all, typed);
  return { shown: all.filter((name) => tagKey(name).includes(tagKey(typed))), typed, exact, creatable: typed !== '' && exact === null };
}

const quoted = (names: readonly string[]): string => {
  const said = names.map((name) => `“${name}”`);
  return said.length <= 1 ? (said[0] ?? '') : `${said.slice(0, -1).join(', ')} and ${said.at(-1) ?? ''}`;
};

function moveWords(noun: string, move: TagMove | undefined): string[] {
  if (move === undefined) return [];
  if (move.to === null) return [`removed the ${noun} ${quoted([move.from ?? ''])}`];
  return [`${move.from === null ? 'set' : 'changed'} the ${noun} to ${quoted([move.to])}`];
}

const labelWords = (verb: string, names: readonly string[]): string[] => (names.length === 0 ? [] : [`${verb} the ${names.length === 1 ? 'label' : 'labels'} ${quoted(names)}`]);

export const tagsClauses = (event: ChatTagsEvent): string[] => [
  ...moveWords('project', event.project),
  ...moveWords('status', event.status),
  ...moveWords('priority', event.priority),
  ...labelWords('added', event.labels?.added ?? []),
  ...labelWords('removed', event.labels?.removed ?? []),
];
