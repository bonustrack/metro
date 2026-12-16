import { cleanChatTag, hasTag, knownTag, tagKey, uniqueTags, type ChatTagKind, type ChatTagOptions, type ChatTags, type ChatTagsChange, type ChatTagsEvent, type TagMove } from '@metro-labs/core/chat-tags';

export interface TagField {
  label: string;
  noun: string;
  empty: string;
  list: keyof ChatTagOptions;
}

export const TAG_FIELDS: Record<ChatTagKind, TagField> = {
  project: { label: 'Project', noun: 'project', empty: 'No project yet', list: 'projects' },
  status: { label: 'Status', noun: 'status', empty: 'No status yet', list: 'statuses' },
  label: { label: 'Labels', noun: 'label', empty: 'No labels yet', list: 'labels' },
};

export const TAG_SECTIONS: readonly ChatTagKind[] = ['project', 'status', 'label'];

export const pickedOf = (tags: ChatTags, kind: ChatTagKind): string[] => {
  if (kind === 'label') return tags.labels;
  const value = tags[kind];
  return value === null ? [] : [value];
};

export const tagChange = (kind: ChatTagKind, picked: readonly string[]): ChatTagsChange => (kind === 'label' ? { labels: [...picked] } : { [kind]: picked[0] ?? null });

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

export function tagsWords(who: string, event: ChatTagsEvent): string {
  const pieces = [...moveWords('project', event.project), ...moveWords('status', event.status), ...labelWords('added', event.labels?.added ?? []), ...labelWords('removed', event.labels?.removed ?? [])];
  if (pieces.length === 0) return `${who} changed the chat.`;
  return `${who} ${pieces.length === 1 ? (pieces[0] ?? '') : `${pieces.slice(0, -1).join(', ')} and ${pieces.at(-1) ?? ''}`}.`;
}
