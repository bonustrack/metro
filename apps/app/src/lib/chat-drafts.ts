import { activeAccount, subscribeAccountScope } from '@metro-labs/client/auth/account';
import { readItem, writeItem } from '@metro-labs/client/platform';
import { isRecord } from '@metro-labs/client/read';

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

export function keepDraft(user: string | null, chat: string, text: string): void {
  if (user === null) return;
  leaveScope ??= subscribeAccountScope(forgetWhenSignedOut);
  const others = Object.entries(keptFor(user)).filter(([id]) => id !== chat);
  const drafts = text.trim() === '' ? others : [...others, [chat, text] as const].slice(-DRAFTS_MAX);
  writeItem(KEY, drafts.length === 0 ? null : JSON.stringify({ user, drafts: Object.fromEntries(drafts) }));
}
