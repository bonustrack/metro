import { activeAccount, subscribeAccountScope } from '@metro-labs/client/auth/account';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { isRecord } from '@metro-labs/client/read';
import { createStore } from './store.js';

const KEY = 'metro.chat.drafts';
const DRAFTS_MAX = 50;

let leaveScope: (() => void) | null = null;

function keptFor(user: string): Record<string, string> {
  const raw = readItem(KEY);
  if (raw === null) return {};
  try {
    const kept: unknown = JSON.parse(raw);
    if (!isRecord(kept) || kept.user !== user || !isRecord(kept.drafts)) return {};
    return Object.fromEntries(Object.entries(kept.drafts).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch {
    return {};
  }
}

function forgetWhenSignedOut(): void {
  if (activeAccount() === null) writeItem(KEY, null);
}

export function draftOf(user: string | null, chat: string): string {
  if (user === null) return '';
  leaveScope ??= subscribeAccountScope(forgetWhenSignedOut);
  return keptFor(user)[chat] ?? '';
}

const changes = createStore(() => 0);
const NONE = new Set<string>();
const NO_DRAFTS: Readonly<Record<string, string>> = {};

export function draftChats(user: string | null): ReadonlySet<string> {
  return user === null ? NONE : new Set(Object.keys(keptFor(user)));
}

export function useDraftChats(enabled: boolean): ReadonlySet<string> {
  changes.use();
  return enabled ? draftChats(activeAccount()?.user.id ?? null) : NONE;
}

export function useDraftMap(enabled: boolean): Readonly<Record<string, string>> {
  changes.use();
  if (!enabled) return NO_DRAFTS;
  const user = activeAccount()?.user.id ?? null;
  return user === null ? NO_DRAFTS : keptFor(user);
}

export function keepDraft(user: string | null, chat: string, text: string): void {
  if (user === null) return;
  leaveScope ??= subscribeAccountScope(forgetWhenSignedOut);
  const before = keptFor(user);
  const others = Object.entries(before).filter(([id]) => id !== chat);
  const empty = text.trim() === '';
  const drafts = empty ? others : [...others, [chat, text] as const].slice(-DRAFTS_MAX);
  writeItem(KEY, drafts.length === 0 ? null : JSON.stringify({ user, drafts: Object.fromEntries(drafts) }));
  if (empty === Object.hasOwn(before, chat)) changes.set(changes.get() + 1);
}
