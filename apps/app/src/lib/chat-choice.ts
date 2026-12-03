import { useState } from 'react';
import { chatModelOf, type ChatModel } from '@metro-labs/core/chat';
import type { TurnChoice } from '@metro-labs/client/api/chat-turns';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { effortOf } from './chat-effort.js';

const CHAT_MODEL_SINCE = '0.1.0-beta.354';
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

export function chatChoiceOf(chat: string): TurnChoice {
  const effort = effortOf(chat);
  const model = modelOf(chat);
  return { ...(effort === null ? {} : { effort }), ...(model === null ? {} : { model }) };
}
