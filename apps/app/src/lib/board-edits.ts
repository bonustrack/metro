import type { Chat } from '@metro-labs/client/api/chats';
import { CHAT_TAG_MAX, knownTag, sameTag, uniqueTags, type ChatFieldKind, type ChatTagKind, type ChatTagOptions, type ChatTags } from '@metro-labs/core/chat-tags';
import type { BoardColumn } from './chat-board.js';

export interface TagEdit {
  kind: ChatTagKind;
  from: string | null;
  to: string | null;
}

const LISTS: Record<ChatTagKind, keyof ChatTagOptions> = { project: 'projects', status: 'statuses', label: 'labels' };

export const editableKind = (by: ChatFieldKind): ChatTagKind | null => (by === 'priority' ? null : by);

function namesAfter(names: readonly string[], { from, to }: TagEdit): string[] {
  if (from === null) return to === null ? [...names] : uniqueTags([...names, to]);
  return uniqueTags(names.flatMap((name) => (!sameTag(name, from) ? [name] : to === null ? [] : [to])));
}

export function optionsAfter(options: ChatTagOptions, edit: TagEdit): ChatTagOptions {
  const list = LISTS[edit.kind];
  return { ...options, [list]: namesAfter(options[list], edit) };
}

function tagsAfter(tags: ChatTags, edit: TagEdit): ChatTags {
  if (edit.from === null) return tags;
  if (edit.kind === 'label') return { ...tags, labels: namesAfter(tags.labels, edit) };
  return sameTag(tags[edit.kind], edit.from) ? { ...tags, [edit.kind]: edit.to } : tags;
}

export const chatsAfter = (chats: readonly Chat[], edit: TagEdit): Chat[] => chats.map((chat) => ({ ...chat, tags: tagsAfter(chat.tags, edit) }));

export const typedName = (name: string): string => name.trim().replace(/\s+/g, ' ');

function titleProblem(columns: readonly BoardColumn[], from: string | null, name: string): string | null {
  const typed = typedName(name);
  if (typed === '') return 'Enter a name.';
  if (Array.from(typed).length > CHAT_TAG_MAX) return `Use at most ${String(CHAT_TAG_MAX)} characters.`;
  const others = columns.flatMap((column) => (column.name === null || sameTag(column.name, from) ? [] : [column.name]));
  const taken = knownTag(others, typed);
  return taken === null ? null : `A column named ${taken} already exists.`;
}

export type TitleCommit = 'enter' | 'blur';
export type TitleEdit = { kind: 'save'; name: string } | { kind: 'close' } | { kind: 'stay' };

export const titleReady = (columns: readonly BoardColumn[], from: string | null, name: string): boolean => titleProblem(columns, from, name) === null;

export function titleEdit(columns: readonly BoardColumn[], from: string | null, name: string, via: TitleCommit): TitleEdit {
  const typed = typedName(name);
  if (typed === from) return { kind: 'close' };
  if (titleReady(columns, from, name)) return { kind: 'save', name: typed };
  return via === 'blur' && (from !== null || typed === '') ? { kind: 'close' } : { kind: 'stay' };
}

export const titleNote = (columns: readonly BoardColumn[], from: string | null, name: string, tried: boolean): string | null =>
  tried || typedName(name) !== '' ? titleProblem(columns, from, name) : null;

const LOST: Record<ChatTagKind, string> = {
  project: 'Its chats stay, and move to No project.',
  status: 'Its chats stay, and move to No status.',
  label: 'Its chats stay. Those with no other label leave the board.',
};

export const deleteColumnLines = (kind: ChatTagKind, name: string): string[] => [`This deletes the ${kind} “${name}” for the whole organization.`, LOST[kind]];
