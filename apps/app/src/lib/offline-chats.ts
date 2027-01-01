import { focusManager, type QueryClient } from '@tanstack/react-query';
import { fetchChat, type Chat, type ChatPage } from '@metro-labs/client/api/chats';
import { NotFoundError } from '@metro-labs/client/api/client';
import { isOnline } from '@metro-labs/client/api/connection';
import { accountScopeIdentity } from '@metro-labs/client/auth/account';
import { forOrganization } from '@metro-labs/client/auth/org-route';
import { logError } from './log.js';
import { dropOffline, keepsOffline, readOffline, saveOffline } from './offline.js';

const AHEAD = 30;
const EVERY_MS = 60_000;
const GAP_MS = 200;

const saved = new Map<string, number>();

const keyOf = (org: string, id: string): string[] => ['org', org, 'chat', id];

export const chatsToSave = (chats: readonly Chat[]): Chat[] =>
  [...chats].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, AHEAD).filter((chat) => chat.activity !== 'working');

async function saveOne(client: QueryClient, org: string, chat: Chat, scope: number): Promise<void> {
  const key = keyOf(org, chat.id);
  const at = `${String(scope)}:${chat.id}`;
  if ((saved.get(at) ?? 0) >= chat.updatedAt) return;
  const shown = client.getQueryData<ChatPage>(key);
  if (shown !== undefined && shown.chat.updatedAt >= chat.updatedAt) return;
  await new Promise((resolve) => { setTimeout(resolve, GAP_MS); });
  if (accountScopeIdentity() !== scope) return;
  const known = readOffline(key) as ChatPage | undefined;
  if (known === undefined || known.chat.updatedAt < chat.updatedAt) {
    const page = await forOrganization(org, () => fetchChat(chat.id, false, known));
    if (accountScopeIdentity() !== scope) return;
    saveOffline(key, page);
  }
  saved.set(at, chat.updatedAt);
}

export async function saveRecentChats(client: QueryClient, org: string, chats: readonly Chat[]): Promise<void> {
  const scope = accountScopeIdentity();
  for (const chat of chatsToSave(chats)) {
    if (accountScopeIdentity() !== scope || !isOnline() || !focusManager.isFocused()) return;
    await saveOne(client, org, chat, scope).catch((err: unknown) => {
      if (!(err instanceof NotFoundError)) throw err;
      dropOffline(keyOf(org, chat.id));
    });
  }
}

export function followRecentChats(client: QueryClient): () => void {
  if (!keepsOffline()) return () => undefined;
  let next = 0;
  let busy = false;
  return client.getQueryCache().subscribe((event) => {
    const [scope, org, kind, more] = event.query.queryKey as readonly unknown[];
    if (event.type !== 'updated' || event.action.type !== 'success' || scope !== 'org' || typeof org !== 'string' || org === 'none' || kind !== 'chats' || more !== undefined) return;
    if (busy || Date.now() < next) return;
    busy = true;
    saveRecentChats(client, org, event.query.state.data as Chat[])
      .catch(logError('offline chats'))
      .finally(() => {
        busy = false;
        next = Date.now() + EVERY_MS;
      });
  });
}
