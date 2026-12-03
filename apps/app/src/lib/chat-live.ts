import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { pollLive, stopLiveWorkers, type LivePost, type LiveView } from '@metro-labs/client/api/chat-turns';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { refreshChat, refreshChats } from './chat-queries.js';
import { logError } from './log.js';
import { queryError } from './queries.js';

const CHAT_LIVE_SINCE = '0.1.0-beta.352';
const POLL_MS = 40_000;
const RETRY_MS = 3_000;
const STOP_WAIT_MS = 30_000;
const NOT_STOPPED = 'Some workers have not stopped yet. Try again.';

export const liveAllowed = (status: ServerStatus | undefined): boolean => status !== undefined && status.state === 'live' && !olderThan(status.version, CHAT_LIVE_SINCE);

export function shouldReread(before: LiveView | null, after: LiveView): boolean {
  if (before === null) return false;
  const post = before.post;
  if (post !== null && (after.post?.id !== post.id || (post.delivery === 'pending' && after.post.delivery !== 'pending'))) return true;
  return before.alive && !after.alive;
}

export function pendingPost(messages: readonly ChatMessage[], post: LivePost | null): LivePost | null {
  return post === null || messages.some((message) => message.id === post.id) ? null : post;
}

export const keptPost = (previous: LivePost | null, view: LiveView): LivePost | null => view.post ?? previous;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function bounded(signal: AbortSignal, run: (signal: AbortSignal) => Promise<LiveView>): Promise<LiveView> {
  const control = new AbortController();
  const stop = (): void => { control.abort(); };
  const timer = setTimeout(stop, POLL_MS);
  signal.addEventListener('abort', stop, { once: true });
  try {
    return await run(control.signal);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

export interface ChatLive {
  view: LiveView | null;
  post: LivePost | null;
  stopping: boolean;
  stopError: string | null;
  stopWorkers: () => void;
}

export function useChatLive(host: string | null, chat: string, ticket: string, enabled: boolean): ChatLive {
  const client = useQueryClient();
  const [view, setView] = useState<LiveView | null>(null);
  const [post, setPost] = useState<LivePost | null>(null);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const current = useRef(ticket);
  current.current = ticket;
  const shown = useRef<LiveView | null>(null);
  useEffect(() => {
    setView(null);
    setPost(null);
    if (host === null || !enabled) return undefined;
    const control = new AbortController();
    const loop = async (): Promise<void> => {
      let last: LiveView | null = null;
      while (!control.signal.aborted) {
        try {
          const next = await bounded(control.signal, (signal) => pollLive(host, current.current, last?.seq ?? -1, signal));
          if (shouldReread(last, next)) refreshChat(client, chat).then(() => refreshChats(client)).catch(logError('chat live'));
          if (!next.alive || next.workers.length === 0) setStopping(false);
          last = next;
          shown.current = next;
          setView(next);
          setPost((previous) => keptPost(previous, next));
        } catch {
          if (!control.signal.aborted) await pause(RETRY_MS);
        }
      }
    };
    loop().catch(logError('chat live'));
    return () => { control.abort(); };
  }, [client, host, chat, enabled]);
  const stopWorkers = (): void => {
    if (host === null) return;
    setStopping(true);
    setStopError(null);
    setTimeout(() => {
      if ((shown.current?.workers.length ?? 0) === 0) return;
      setStopping(false);
      setStopError(NOT_STOPPED);
    }, STOP_WAIT_MS);
    stopLiveWorkers(host, current.current).then(
      (stopped) => { if (!stopped) setStopping(false); },
      (err: unknown) => {
        setStopping(false);
        setStopError(queryError(err, 'The workers were not stopped.'));
      },
    );
  };
  return { view, post, stopping, stopError, stopWorkers };
}
