import { useSyncExternalStore } from 'react';
import type { ChatFieldKind, ChatTags } from '@metro-labs/core/chat-tags';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { pickedOf, TAG_FIELDS, TAG_SECTIONS } from './chat-tags.js';

export const SIDE_SECTIONS = ['members', 'projects', 'statuses', 'priority', 'labels', 'workers', 'usage'] as const;

export type SideSectionId = (typeof SIDE_SECTIONS)[number];

export interface SideView {
  hidden: ReadonlySet<SideSectionId>;
  empty: boolean;
}

const KEY = 'metro.chat.side';
const CLOSED_KEY = 'metro.chat.side.closed';
const EMPTY = 'empty';

export const sideKeptOpen = (): boolean => readItem(CLOSED_KEY) !== 'closed';

export function keepSideOpen(open: boolean): void {
  writeItem(CLOSED_KEY, open ? null : 'closed');
}

export const parseSideView = (stored: string | null): SideView => {
  const kept = (stored ?? '').split(',');
  return { hidden: new Set(SIDE_SECTIONS.filter((section) => kept.includes(section))), empty: kept.includes(EMPTY) };
};

export const sideViewWords = (view: SideView): string | null => {
  const kept = [...SIDE_SECTIONS.filter((section) => view.hidden.has(section)), ...(view.empty ? [EMPTY] : [])];
  return kept.length === 0 ? null : kept.join(',');
};

export const tagSectionsShown = (view: SideView, tags: ChatTags | null): ChatFieldKind[] =>
  TAG_SECTIONS.filter((kind) => !view.hidden.has(TAG_FIELDS[kind].list) && (view.empty || (tags !== null && pickedOf(tags, kind).length > 0)));

const listeners = new Set<() => void>();
let view: SideView | null = null;

const read = (): SideView => {
  view ??= parseSideView(readItem(KEY));
  return view;
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

function keep(next: SideView): void {
  view = next;
  writeItem(KEY, sideViewWords(next));
  for (const listener of listeners) listener();
}

export function toggleSideSection(section: SideSectionId): void {
  const { hidden, empty } = read();
  const next = new Set(hidden);
  if (!next.delete(section)) next.add(section);
  keep({ hidden: next, empty });
}

export function toggleSideEmpty(): void {
  const { hidden, empty } = read();
  keep({ hidden, empty: !empty });
}

export const useSideView = (): SideView => useSyncExternalStore(subscribe, read, read);
