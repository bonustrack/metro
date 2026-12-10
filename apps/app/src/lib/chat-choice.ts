import { useEffect, useState } from 'react';
import { chatModelOf, type ChatModel } from '@metro-labs/core/chat';
import type { LivePost, LiveView, TurnChoice } from '@metro-labs/client/api/chat-turns';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { effortAllowed, effortOf } from './chat-effort.js';
import type { ChatModelView } from './chat-model.js';

const CHAT_MODEL_SINCE = '0.1.0-beta.353';
const KEY = 'metro.chat.model:';

export type ModelChoice = ChatModel | null;

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function modelOf(chat: string): ModelChoice {
  const kept = readItem(`${KEY}${chat}`);
  return kept === null ? null : chatModelOf(parsed(kept));
}

export function keepModel(chat: string, pick: ModelChoice): void {
  writeItem(`${KEY}${chat}`, pick === null ? null : JSON.stringify({ connection: pick.connection, model: pick.model }));
}

export function useChatModelChoice(chat: string): [ModelChoice, (pick: ModelChoice) => void] {
  const [kept, setKept] = useState(() => ({ chat, pick: modelOf(chat) }));
  const choose = (pick: ModelChoice): void => {
    keepModel(chat, pick);
    setKept({ chat, pick });
  };
  return [kept.chat === chat ? kept.pick : modelOf(chat), choose];
}

export const modelAllowed = (status: ServerStatus | undefined): boolean => status !== undefined && status.state === 'live' && !olderThan(status.version, CHAT_MODEL_SINCE);

export const modelFor = (status: ServerStatus | undefined, pick: ModelChoice): ModelChoice => (modelAllowed(status) ? pick : null);

export type ChoiceMode = 'pending' | 'none' | 'name' | 'effort' | 'full';

export function choiceMode(status: ServerStatus | undefined): ChoiceMode {
  if (status === undefined) return 'pending';
  if (status.state !== 'live') return 'none';
  if (modelAllowed(status)) return 'full';
  return effortAllowed(status) ? 'effort' : 'name';
}

export type ChoiceScope = 'chat' | 'new';

export function choiceLabel(shown: ChatModelView, effort: string | null, caveat: string | null = null): string {
  if (shown.kind !== 'shown') return `Effort: ${effort ?? 'Default'}`;
  const named = `${shown.label}${shown.zdr ? ', zero data retention' : ''}`;
  const base = effort === null ? `Model: ${named}` : `Model and effort: ${named}, ${effort}`;
  return shown.zdr && caveat !== null ? `${base}. ${caveat}` : base;
}

export const sameModel = (a: ModelChoice, b: ModelChoice): boolean => (a === null || b === null ? a === b : a.connection === b.connection && a.model === b.model);

export function chatChoiceOf(chat: string): TurnChoice {
  const effort = effortOf(chat);
  const model = modelOf(chat);
  return { ...(effort === null ? {} : { effort }), ...(model === null ? {} : { model }) };
}

const CHOICE_WAITS = 'Work still runs in this chat, so the new model and effort apply once it ends.';

export const workRuns = (view: LiveView | null, post: LivePost | null): boolean => (view?.workers.length ?? 0) > 0 || (post !== null && !post.done);

export function useChoiceWait(busy: boolean): { note: string | null; changed: () => void } {
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    if (!busy) setChanged(false);
  }, [busy]);
  return { note: busy && changed ? CHOICE_WAITS : null, changed: () => { if (busy) setChanged(true); } };
}
