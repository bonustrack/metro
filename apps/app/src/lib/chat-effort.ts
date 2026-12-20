import { useState } from 'react';
import { CHAT_EFFORTS, isChatEffort, type ChatEffort } from '@metro-labs/core/chat';
import type { ModelSettings, Provider } from '@metro-labs/client/api/model';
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

export const mainEffortOf = (settings: ModelSettings | undefined): EffortLevel | null => settings?.effort?.main ?? null;

const gatewayLevel = (main: EffortLevel | null): ChatEffort | null => (main === null || main === 'asked' ? null : main);

export const effortLabel = (effort: EffortChoice, main: EffortLevel | null): string => (effort === null && main !== null ? `${EFFORT_WORD[main]} (default)` : effortWord(effort));

export const effortShort = (effort: EffortChoice, main: EffortLevel | null): string => effortWord(effort ?? gatewayLevel(main));

export function effortValue(effort: EffortChoice, main: EffortLevel | null): string {
  const level = gatewayLevel(main);
  return effort === null && level !== null ? `${WORDS[level]} · default` : effortWord(effort);
}

const LEVEL_IN_ID = /-(?:minimal|low|medium|high|xhigh)$/;

export const levelFixed = (provider: Provider | undefined, model: string | null): boolean => provider === 'gemini' && model !== null && LEVEL_IN_ID.test(model);

export const EFFORT_NOTE = 'Default is the level set on the Gateway page.';

export interface EffortRow {
  choice: EffortChoice;
  word: string;
  tag: string | null;
  checked: boolean;
}

export function effortRows(effort: EffortChoice, main: EffortLevel | null): EffortRow[] {
  const level = gatewayLevel(main);
  const inUse = effort ?? level;
  const levels = CHAT_EFFORTS.map((each) => ({ choice: each === level ? null : each, word: WORDS[each], tag: each === level ? 'Default' : null, checked: each === inUse }));
  if (level !== null) return levels;
  return [{ choice: null, word: 'Default', tag: main === 'asked' ? EFFORT_WORD.asked : null, checked: effort === null }, ...levels];
}

export function effortStep(effort: EffortChoice, by: number, main: EffortLevel | null): EffortChoice {
  const rows = effortRows(effort, main);
  const next = rows[Math.min(rows.length - 1, Math.max(0, rows.findIndex((row) => row.checked) + by))];
  return next === undefined ? effort : next.choice;
}

export function effortOf(chat: string): EffortChoice {
  const kept = readItem(`${KEY}${chat}`);
  return isChatEffort(kept) ? kept : null;
}

export function keepEffort(chat: string, effort: EffortChoice): void {
  writeItem(`${KEY}${chat}`, effort);
}

export function useKeptChoice<T>(chat: string, read: (chat: string) => T, keep: (chat: string, value: T) => void): [T, (value: T) => void] {
  const [kept, setKept] = useState(() => ({ chat, value: read(chat) }));
  const pick = (value: T): void => {
    keep(chat, value);
    setKept({ chat, value });
  };
  return [kept.chat === chat ? kept.value : read(chat), pick];
}

export const useChatEffort = (chat: string): [EffortChoice, (effort: EffortChoice) => void] => useKeptChoice(chat, effortOf, keepEffort);

export const effortAllowed = (status: ServerStatus | undefined): boolean => !olderThan(status?.version ?? null, CHAT_EFFORT_SINCE);

export const effortFor = (status: ServerStatus | undefined, effort: EffortChoice): EffortChoice => (effortAllowed(status) ? effort : null);
