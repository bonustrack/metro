import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CHAT_BROWSER_SINCE, CHAT_STREAM_SINCE, pollLive, stopLiveWorkers, streamLive, streamRefused, type LivePost, type LiveView, type StreamHandlers } from '@metro-labs/client/api/chat-turns';
import { ForbiddenError } from '@metro-labs/client/api/client';
import { viewTicket, watchTicket, type ChatMessage } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { refreshChat, refreshChats } from './chat-queries.js';
import { refuseWatch } from './chat-watch.js';
import { logError } from './log.js';
import { queryError } from './queries.js';

const CHAT_LIVE_SINCE = '0.1.0-beta.352';
const POLL_MS = 40_000;
const RETRY_MS = 3_000;
const SHORT_STREAM_MS = 5_000;
const RENEW_GAP_MS = 60_000;
const STOP_WAIT_MS = 30_000;
const NOT_STOPPED = { one: 'The worker has not stopped yet. Try again.', all: 'Some workers have not stopped yet. Try again.' } as const;

export interface WorkerStopState {
  worker: string;
  all: boolean;
  busy: boolean;
  error: string | null;
}

export const stopDone = (stop: Pick<WorkerStopState, 'worker' | 'all'>, view: LiveView | null): boolean =>
  view === null || !view.alive || (stop.all ? view.workers.length === 0 : !view.workers.some((one) => one.id === stop.worker));

export const liveAllowed = (status: ServerStatus | undefined): boolean => status !== undefined && status.state === 'live' && !olderThan(status.version, CHAT_LIVE_SINCE);

export const browserAllowed = (status: ServerStatus | undefined): boolean => status?.state === 'live' && !olderThan(status.version, CHAT_BROWSER_SINCE);

export const streamAllowed = (status: ServerStatus | undefined): boolean => status !== undefined && status.state === 'live' && !olderThan(status.version, CHAT_STREAM_SINCE);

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

const sameView = (shown: LiveView, next: LiveView): boolean => shown.seq === next.seq && shown.alive === next.alive && JSON.stringify(shown) === JSON.stringify(next);

export const keptView = (shown: LiveView | null, next: LiveView): LiveView => (shown !== null && sameView(shown, next) ? shown : next);

export const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function bounded<T>(signal: AbortSignal, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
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

interface StreamRead<T> {
  open: (handlers: StreamHandlers<T>) => Promise<void>;
  take: (view: T) => boolean;
  retryMs: number;
  noStream: () => void;
}

export async function streamed<T>({ open, take, retryMs, noStream }: StreamRead<T>): Promise<boolean> {
  let going = true;
  let opened = false;
  let views = 0;
  const since = Date.now();
  const onView = (view: T): boolean => {
    views += 1;
    going = take(view);
    return going;
  };
  try {
    await open({ onOpen: () => { opened = true; }, onView });
  } catch (err) {
    if (opened || streamRefused(err)) throw err;
    noStream();
  }
  if (going && opened && views === 0 && Date.now() - since < SHORT_STREAM_MS) await pause(retryMs);
  return going;
}

export interface ChatLive {
  view: LiveView | null;
  browserEnded?: boolean;
  post: LivePost | null;
  stop: WorkerStopState | null;
  stopWorker: (worker: string, all: boolean) => void;
}

export interface LiveWatch {
  renew: () => Promise<string>;
  refused?: () => void;
}

export function liveWatch(host: string, chat: string, reads: boolean, agent?: string): LiveWatch {
  if (reads) return { renew: () => watchTicket(chat, agent), refused: () => { refuseWatch(host); } };
  return { renew: () => viewTicket(chat, agent) };
}

export interface LiveReader {
  poll: typeof pollLive;
  stream: typeof streamLive;
  host: string;
  ticket: () => string;
  streams: () => boolean;
  signal: AbortSignal;
  apply: (last: LiveView | null, next: LiveView) => LiveView;
  watch: LiveWatch;
}

export class LiveFollow {
  private last: LiveView | null = null;
  private noStream = false;
  private renewed: { previous: string; ticket: string } | null = null;
  private renewedAt = 0;

  constructor(private readonly reader: LiveReader) {}

  private ticket(): string {
    const current = this.reader.ticket();
    return this.renewed?.previous === current ? this.renewed.ticket : current;
  }

  private async afterFailure(err: unknown): Promise<'stop' | 'again' | 'wait'> {
    const { watch, signal } = this.reader;
    if (!(err instanceof ForbiddenError) || signal.aborted) return 'wait';
    if (Date.now() - this.renewedAt <= RENEW_GAP_MS) {
      if (watch.refused === undefined) return 'wait';
      watch.refused();
      return 'stop';
    }
    this.renewedAt = Date.now();
    try {
      this.renewed = { previous: this.reader.ticket(), ticket: await watch.renew() };
      return 'again';
    } catch (failed) {
      logError('chat live')(failed);
      return 'wait';
    }
  }

  private take(next: LiveView): boolean {
    this.last = this.reader.apply(this.last, next);
    return true;
  }

  private async once(): Promise<void> {
    const { host, signal } = this.reader;
    if (!this.noStream && this.reader.streams()) {
      await streamed<LiveView>({ open: (handlers) => this.reader.stream(host, this.ticket(), this.last?.seq ?? -1, signal, handlers), take: (next) => this.take(next), retryMs: RETRY_MS, noStream: () => { this.noStream = true; } });
      return;
    }
    this.take(await bounded(signal, (bound) => this.reader.poll(host, this.ticket(), this.last?.seq ?? -1, bound)));
  }

  async run(): Promise<void> {
    while (!this.reader.signal.aborted) {
      try {
        await this.once();
      } catch (err) {
        const next = await this.afterFailure(err);
        if (next === 'stop') return;
        if (next === 'wait' && !this.reader.signal.aborted) await pause(RETRY_MS);
      }
    }
  }
}

export function useChatLive(host: string | null, chat: string, ticket: string, enabled: boolean, streams = false, reads = false, ephemeral?: () => Promise<string>, agent?: string): ChatLive {
  const client = useQueryClient();
  const [view, setView] = useState<LiveView | null>(null);
  const [browserEnded, setBrowserEnded] = useState(false);
  const [post, setPost] = useState<LivePost | null>(null);
  const [stop, setStop] = useState<WorkerStopState | null>(null);
  const current = useRef(ticket);
  current.current = ticket;
  const streaming = useRef(streams);
  streaming.current = streams;
  const renewRef = useRef(ephemeral);
  renewRef.current = ephemeral;
  const shown = useRef<LiveView | null>(null);
  const isEphemeral = ephemeral !== undefined;
  useEffect(() => {
    setView(null);
    setBrowserEnded(false);
    setPost(null);
    if (host === null || !enabled) return undefined;
    const control = new AbortController();
    const apply = (last: LiveView | null, next: LiveView): LiveView => {
      if (!isEphemeral && shouldReread(last, next)) refreshChat(client, chat).then(() => refreshChats(client)).catch(logError('chat live'));
      setStop((asked) => (asked !== null && asked.busy && stopDone(asked, next) ? { ...asked, busy: false } : asked));
      if (last?.browser !== next.browser) setBrowserEnded(next.browser === undefined);
      const kept = keptView(last, next);
      shown.current = kept;
      setView(kept);
      setPost((previous) => keptPost(previous, kept));
      return kept;
    };
    const watch = isEphemeral
      ? { renew: () => renewRef.current?.() ?? Promise.resolve(current.current), refused: () => undefined }
      : liveWatch(host, chat, reads, agent);
    new LiveFollow({ poll: pollLive, stream: streamLive, host, ticket: () => current.current, streams: () => streaming.current, signal: control.signal, apply, watch }).run().catch(logError('chat live'));
    return () => { control.abort(); };
  }, [client, host, chat, agent, enabled, reads, isEphemeral]);
  const stopWorker = (worker: string, all: boolean): void => {
    if (host === null || reads) return;
    const asked: WorkerStopState = { worker, all, busy: true, error: null };
    const settle = (error: string | null): void => {
      setStop((now) => (now !== null && now.worker === worker && now.busy ? { ...now, busy: false, error } : now));
    };
    setStop(asked);
    setTimeout(() => {
      if (!stopDone(asked, shown.current)) settle(all ? NOT_STOPPED.all : NOT_STOPPED.one);
    }, STOP_WAIT_MS);
    stopLiveWorkers(host, current.current, all ? null : worker).then(
      (stopped) => { if (!stopped) settle(null); },
      (err: unknown) => { settle(queryError(err, all ? 'The workers were not stopped.' : 'The worker was not stopped.')); },
    );
  };
  return { view, browserEnded, post, stop, stopWorker };
}
