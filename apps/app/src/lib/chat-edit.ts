import { useEffect, type RefObject } from 'react';
import type { TextInput } from 'react-native';
import { draftOf, keepDraft } from './chat-drafts.js';
import { useStable } from './use-stable.js';

export interface ChatDraft {
  chat: string;
  read: () => string;
  keep: (text: string) => void;
}

const composers = new Map<string, (text: string) => void>();

export const draftIn = (me: string | null, chat: string): ChatDraft => ({ chat, read: () => draftOf(me, chat), keep: (text) => { keepDraft(me, chat, text); } });

export const withDraft = (text: string, draft: string): string => (draft.trim() === '' ? text : `${text}\n\n${draft}`);

export function editInComposer(me: string | null, chat: string, text: string): void {
  const put = composers.get(chat);
  if (put === undefined) keepDraft(me, chat, withDraft(text, draftOf(me, chat)));
  else put(text);
}

export function openComposer(chat: string, put: (text: string) => void): () => void {
  composers.set(chat, put);
  return () => {
    if (composers.get(chat) === put) composers.delete(chat);
  };
}

export function useEditedText(draft: ChatDraft | undefined, current: () => string, setText: (text: string) => void, input: RefObject<TextInput | null>): void {
  const chat = draft?.chat;
  const put = useStable((text: string): void => {
    setText(withDraft(text, current()));
    input.current?.focus();
  });
  useEffect(() => (chat === undefined ? undefined : openComposer(chat, put)), [chat, put]);
}
