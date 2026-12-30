import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { AuthError } from '@metro-labs/client/api/client';
import { followLive, type LiveNotice } from '@metro-labs/client/api/live';
import { checkConnection, isOnline, subscribeOnline } from '@metro-labs/client/api/connection';
import { AccountChangedError, accountScopeIdentity, subscribeAccountScope } from '@metro-labs/client/auth/account';
import { refreshAccessApprovals } from './access-queries.js';
import { refreshApprovals } from './agent-status.js';
import { refreshChat, refreshChatList, refreshChats } from './chat-queries.js';
import { setLive } from './live-state.js';
import { logError } from './log.js';
import { knownServer } from './queries.js';
import { refreshRemoteApprovals } from './remote-agents.js';
import { refreshRoutines } from './routine-queries.js';

const RETRY_MS = 2_000;
const RETRY_MAX_MS = 60_000;
const SETTLED_MS = 30_000;
const SPREAD_MS = 1_000;
const BOX_RELAY_MS = 2_000;
const COVERED = new Set(['chats', 'chat', 'chat-view', 'own-access-approvals', 'remote-approvals', 'routines']);

export interface LiveDeps {
  follow: typeof followLive;
  wait: (ms: number, signal: AbortSignal) => Promise<void>;
  later: (run: () => void, ms: number) => void;
  now: () => number;
  spread: () => number;
}

function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      leave();
      resolve();
    };
    const timer = setTimeout(done, ms);
    const leave = subscribeOnline(() => {
      if (isOnline()) done();
    });
    signal.addEventListener('abort', done, { once: true });
  });
}

const LIVE: LiveDeps = {
  follow: followLive,
  wait: waitFor,
  later: (run, ms) => {
    setTimeout(run, ms);
  },
  now: () => Date.now(),
  spread: () => Math.floor(Math.random() * SPREAD_MS),
};

const covered = (key: readonly unknown[]): boolean => key[0] === 'approvals' || (key[0] === 'org' && typeof key[2] === 'string' && COVERED.has(key[2]));

export function refreshMissed(client: QueryClient, since: number): Promise<void> {
  return client.invalidateQueries({ predicate: (query) => covered(query.queryKey) && query.state.dataUpdatedAt > 0 && query.state.dataUpdatedAt < since });
}

export function applyNotice(client: QueryClient, notice: LiveNotice, deps: Pick<LiveDeps, 'later'> = LIVE): void {
  const failed = logError('live update');
  switch (notice.t) {
    case 'chat':
      Promise.all([refreshChat(client, notice.chat), refreshChats(client)]).catch(failed);
      return;
    case 'chats':
      refreshChatList(client, notice.tags).catch(failed);
      return;
    case 'access':
      refreshAccessApprovals(client).catch(failed);
      return;
    case 'routines':
      refreshRoutines(client).catch(failed);
      return;
    case 'approvals': {
      refreshRemoteApprovals(client, notice.agent).catch(failed);
      const host = knownServer(client, notice.agent)?.host ?? null;
      if (host !== null) deps.later(() => { refreshApprovals(client, host).catch(failed); }, BOX_RELAY_MS);
    }
  }
}

const ended = (err: unknown): boolean => err instanceof AuthError || err instanceof AccountChangedError;

export async function followChanges(client: QueryClient, signal: AbortSignal, deps: LiveDeps = LIVE): Promise<void> {
  const scope = accountScopeIdentity();
  const checkAccount = (): void => {
    if (accountScopeIdentity() !== scope) throw new AccountChangedError();
  };
  let pause = RETRY_MS;
  while (!signal.aborted) {
    const asked = deps.now();
    let opened = 0;
    try {
      await deps.follow(signal, {
        checkAccount,
        onOpen: () => {
          opened = deps.now();
          setLive(true);
          refreshMissed(client, asked).catch(logError('live catch up'));
        },
        onNotice: (notice) => {
          applyNotice(client, notice, deps);
        },
      });
    } catch (err) {
      if (ended(err)) return;
    } finally {
      setLive(false);
    }
    if (signal.aborted) return;
    checkConnection().catch(logError('connection'));
    const settled = opened > 0 && deps.now() - opened >= SETTLED_MS;
    await deps.wait(settled ? deps.spread() : pause, signal);
    pause = settled ? RETRY_MS : Math.min(pause * 2, RETRY_MAX_MS);
  }
}

export function startLiveUpdates(client: QueryClient, deps: LiveDeps = LIVE): () => void {
  let control = new AbortController();
  const run = (): void => {
    followChanges(client, control.signal, deps).catch(logError('live updates'));
  };
  run();
  const leave = subscribeAccountScope(() => {
    control.abort();
    control = new AbortController();
    run();
  });
  return () => {
    leave();
    control.abort();
  };
}

export function useLiveUpdates(): void {
  const client = useQueryClient();
  useEffect(() => startLiveUpdates(client), [client]);
}
