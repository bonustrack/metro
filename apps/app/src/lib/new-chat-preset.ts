import { useEffect } from 'react';
import { sameTag, type ChatFieldKind, type ChatTags, type ChatTagsChange } from '@metro-labs/core/chat-tags';
import type { TagEdit } from './board-edits.js';
import { tagChange } from './chat-tags.js';
import { createStore } from './store.js';

export interface NewChatPreset {
  kind: ChatFieldKind;
  name: string;
}

const preset = createStore<NewChatPreset | null>(() => null);

export const setNewChatPreset = preset.set;
export const useChosenPreset = preset.use;

export function followedPreset(now: NewChatPreset | null, { kind, from, to }: TagEdit): NewChatPreset | null {
  if (now?.kind !== kind || !sameTag(now.name, from)) return now;
  return to === null ? null : { kind, name: to };
}

export const followPreset = (edit: TagEdit): void => { preset.set(followedPreset(preset.get(), edit)); };

export function useNewChatPreset(): NewChatPreset | null {
  useEffect(() => () => { preset.set(null); }, []);
  return preset.use();
}

export function startTags(tags: ChatTags, project: string | null, picked: NewChatPreset | null): ChatTagsChange | null {
  const change: ChatTagsChange = {
    ...(project !== null && tags.project === null ? { project } : {}),
    ...(picked === null || picked.kind === 'project' ? {} : tagChange(picked.kind, [picked.name])),
  };
  return Object.keys(change).length === 0 ? null : change;
}
