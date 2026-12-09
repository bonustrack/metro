import { useState } from 'react';
import { CHAT_EFFORTS, isChatEffort, type ChatEffort } from '@metro-labs/core/chat';
import type { ModelSettings } from '@metro-labs/client/api/model';
import type { EffortLevel } from '@metro-labs/client/api/model-route';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { EFFORT_WORD } from './model-words.js';

const CHAT_EFFORT_SINCE = '0.1.0-beta.344';
const KEY = 'metro.chat.effort:';

export type EffortChoice = ChatEffort | null;

const WORDS: Record<ChatEffort, string> = { low: 'Low', medium: 'Medium', high: 'High', max: 'Max' };

export const effortWord = (effort: EffortChoice): string => (effort === null ? 'Default' : WORDS[effort]);

export const EFFORT_CHOICES: readonly EffortChoice[] = [null, ...CHAT_EFFORTS];

export const mainEffortOf = (settings: ModelSettings | undefined): EffortLevel | null => settings?.effort?.main ?? null;

export const effortItem = (effort: EffortChoice, main: EffortLevel | null): string => (effort === null && main !== null ? `Default: ${EFFORT_WORD[main]}` : effortWord(effort));

export const effortLabel = (effort: EffortChoice, main: EffortLevel | null): string => (effort === null && main !== null ? `${EFFORT_WORD[main]} (default)` : effortWord(effort));

export const effortShort = (effort: EffortChoice, main: EffortLevel | null): string => (effort === null && main !== null ? EFFORT_WORD[main] : effortWord(effort));

export function effortOf(chat: string): EffortChoice {
  const kept = readItem(`${KEY}${chat}`);
  return isChatEffort(kept) ? kept : null;
}

export function keepEffort(chat: string, effort: EffortChoice): void {
  writeItem(`${KEY}${chat}`, effort);
}

export function useChatEffort(chat: string): [EffortChoice, (effort: EffortChoice) => void] {
  const [kept, setKept] = useState(() => ({ chat, effort: effortOf(chat) }));
  const pick = (effort: EffortChoice): void => {
    keepEffort(chat, effort);
    setKept({ chat, effort });
  };
  return [kept.chat === chat ? kept.effort : effortOf(chat), pick];
}

export const effortAllowed = (status: ServerStatus | undefined): boolean => status !== undefined && status.state === 'live' && !olderThan(status.version, CHAT_EFFORT_SINCE);

export const effortFor = (status: ServerStatus | undefined, effort: EffortChoice): EffortChoice => (effortAllowed(status) ? effort : null);
