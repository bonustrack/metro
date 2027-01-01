import { focusManager, type Query, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { ForbiddenError, NotFoundError } from '@metro-labs/client/api/client';
import type { ChatPage } from '@metro-labs/client/api/chats';
import { activeAccount } from '@metro-labs/client/auth/account';
import { logError } from './log.js';

const VERSION = 'v1';
const SAVE_MS = 30_000;
const CHATS_KEPT = 60;
const KINDS = new Set(['chats', 'chat', 'chat-view', 'chat-tags', 'organization']);

export interface OfflineFiles {
  read: (name: string) => string | null;
  write: (name: string, text: string) => void;
  drop: (name: string) => void;
  dropAll: () => void;
  newestFirst: () => string[];
}

let files: OfflineFiles | null = null;
const waiting = new Map<string, Query>();
const written = new Map<string, unknown>();
let timer: ReturnType<typeof setTimeout> | null = null;

export function setOfflineFiles(next: OfflineFiles | null): void {
  files = next;
  written.clear();
}

export const keepsOffline = (): boolean => files !== null;

function nameOf(key: QueryKey): string | null {
  const user = activeAccount()?.user.id;
  const [scope, org, kind, ...rest] = key;
  if (user === undefined || scope !== 'org' || org === 'none' || typeof kind !== 'string' || !KINDS.has(kind) || rest.length !== (kind === 'chat' ? 1 : 0)) return null;
  return [VERSION, user, org, kind, ...rest].map((part) => encodeURIComponent(String(part))).join('~');
}

function attempt<T>(what: string, run: (to: OfflineFiles) => T): T | undefined {
  try {
    return files === null ? undefined : run(files);
  } catch (err) {
    logError(what)(err);
    return undefined;
  }
}

export function readOffline(key: QueryKey): unknown {
  const name = files === null ? null : nameOf(key);
  if (name === null) return undefined;
  return attempt('offline.read', (from): unknown => {
    const text = from.read(name);
    return text === null ? undefined : JSON.parse(text);
  });
}

const withoutTickets = (kind: unknown, data: unknown): unknown => (kind === 'chat' ? { ...(data as ChatPage), ticket: '', watch: '' } : data);

const markOf = (kind: unknown, data: unknown): unknown => (kind === 'chat' ? ((data as ChatPage).rev ?? data) : data);

function write(name: string, kind: unknown, data: unknown): void {
  const mark = markOf(kind, data);
  if (written.get(name) === mark) return;
  attempt('offline.write', (to) => {
    to.write(name, JSON.stringify(withoutTickets(kind, data)));
    written.set(name, mark);
  });
}

export function saveOffline(key: QueryKey, data: unknown): void {
  const name = nameOf(key);
  if (name !== null) write(name, key[2], data);
}

export function dropOffline(key: QueryKey): void {
  const name = nameOf(key);
  if (name === null) return;
  waiting.delete(name);
  written.delete(name);
  attempt('offline.drop', (from) => { from.drop(name); });
}

function stopTimer(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

export function forgetOffline(): void {
  stopTimer();
  waiting.clear();
  written.clear();
  attempt('offline.forget', (from) => { from.dropAll(); });
}

function dropOldest(from: OfflineFiles): void {
  const chats = from.newestFirst().filter((name) => name.split('~')[3] === 'chat');
  for (const name of chats.slice(CHATS_KEPT)) {
    from.drop(name);
    written.delete(name);
  }
}

function saveWaiting(): void {
  stopTimer();
  if (waiting.size === 0) return;
  const queries = [...waiting];
  waiting.clear();
  for (const [name, query] of queries) if (query.state.data !== undefined) write(name, query.queryKey[2], query.state.data);
  attempt('offline.prune', dropOldest);
}

function saveSoon(query: Query): void {
  const name = nameOf(query.queryKey);
  if (name === null) return;
  waiting.set(name, query);
  timer ??= setTimeout(saveWaiting, SAVE_MS);
}

const isGone = (err: unknown): boolean => err instanceof NotFoundError || err instanceof ForbiddenError;

export function followOffline(client: QueryClient): () => void {
  if (files === null) return () => undefined;
  const leaveCache = client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated') return;
    const query = event.query as Query;
    if (event.action.type === 'success') saveSoon(query);
    else if (event.action.type === 'error' && isGone(event.action.error)) dropOffline(query.queryKey);
  });
  const leaveFocus = focusManager.subscribe((focused) => {
    if (!focused) saveWaiting();
  });
  return () => {
    leaveCache();
    leaveFocus();
    saveWaiting();
  };
}

interface FromOffline<T> {
  initialData?: () => T | undefined;
  initialDataUpdatedAt?: number;
  refetchOnMount?: boolean;
}

export const fromOffline = <T>(key: QueryKey): FromOffline<T> =>
  files === null ? {} : { initialData: () => readOffline(key) as T | undefined, initialDataUpdatedAt: 0, refetchOnMount: true };
