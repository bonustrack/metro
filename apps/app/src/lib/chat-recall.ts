import type { ChatMessage } from '@metro-labs/client/api/chats';

export interface Recall {
  at: number | null;
  draft: string;
}

export const NO_RECALL: Recall = { at: null, draft: '' };

export type RecallKey = 'up' | 'down';

interface Moved {
  state: Recall;
  text: string;
}

export const isOwn = (message: ChatMessage, me: string | null): boolean => me !== null && message.role === 'user' && message.author === me && message.via === undefined;

export function ownTexts(messages: readonly ChatMessage[], me: string | null): string[] {
  if (me === null) return [];
  const texts: string[] = [];
  for (const message of messages) {
    const text = isOwn(message, me) ? (message.text ?? '') : '';
    if (text.trim() !== '' && texts[texts.length - 1] !== text) texts.push(text);
  }
  return texts;
}

function older(entries: readonly string[], state: Recall, text: string, at: number | null, firstLine: boolean): Moved | null {
  if (at === null) {
    const last = entries.length - 1;
    return firstLine && last >= 0 ? { state: { at: last, draft: text }, text: entries[last] ?? '' } : null;
  }
  const next = Math.max(0, at - 1);
  return { state: { at: next, draft: state.draft }, text: entries[next] ?? '' };
}

function newer(entries: readonly string[], state: Recall, at: number | null): Moved | null {
  if (at === null) return null;
  const next = at + 1;
  return next < entries.length ? { state: { at: next, draft: state.draft }, text: entries[next] ?? '' } : { state: NO_RECALL, text: state.draft };
}

export function recallStep(entries: readonly string[], state: Recall, text: string, key: RecallKey, firstLine: boolean): Moved | null {
  const at = state.at !== null && entries[state.at] === text ? state.at : null;
  return key === 'up' ? older(entries, state, text, at, firstLine) : newer(entries, state, at);
}
