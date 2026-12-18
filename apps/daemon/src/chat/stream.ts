import type { IncomingMessage, ServerResponse } from 'node:http';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { openEventStream, type EventSink } from '@metro-labs/http/event-stream';

const BEAT_MS = 15_000;
const STREAMS_MAX = 100;
const HELD_MIN_MS = 25_000;
const FULL = 'The agent has too many live chat streams open. Try again in a moment.';

export interface Feed<T extends { seq: number }> {
  read: (after: number, waitMs: number) => Promise<T>;
  key: (view: T) => string;
  ended: (view: T) => boolean;
}

export interface FeedTerms {
  after: number;
  expiresAt: number;
}

export interface StreamLimits {
  max?: number;
  beatMs?: number;
  now?: () => number;
}

function failureOf(err: unknown): { status: number; error: string } {
  if (err instanceof ApiError) return { status: err.status, error: err.message };
  log.warn({ err: errMsg(err) }, 'chat: a live chat stream failed');
  return { status: 500, error: 'chat failed' };
}

export class ChatStreams {
  private open = 0;

  constructor(private readonly limits: StreamLimits = {}) {}

  get count(): number {
    return this.open;
  }

  private now(): number {
    return (this.limits.now ?? Date.now)();
  }

  async serve<T extends { seq: number }>(req: IncomingMessage, res: ServerResponse, feed: Feed<T>, terms: FeedTerms): Promise<void> {
    if (this.open >= (this.limits.max ?? STREAMS_MAX)) throw new ApiError(FULL, 429);
    this.open += 1;
    const sink = openEventStream(req, res, 'chat');
    try {
      await this.pump(sink, feed, terms);
    } catch (err) {
      sink.send(JSON.stringify(failureOf(err)), undefined, 'failure');
    } finally {
      this.open -= 1;
      sink.end();
    }
  }

  private async pump<T extends { seq: number }>(sink: EventSink, feed: Feed<T>, terms: FeedTerms): Promise<void> {
    const until = Math.max(terms.expiresAt, this.now() + HELD_MIN_MS);
    let after = terms.after;
    let last: string | null = null;
    sink.comment('open');
    while (!sink.closed) {
      const wait = Math.min(this.limits.beatMs ?? BEAT_MS, until - this.now());
      if (wait <= 0) return;
      const view = await Promise.race([feed.read(after, wait), sink.gone]);
      if (view === null || sink.closed) return;
      const key = feed.key(view);
      if (key === last) sink.comment('beat');
      else sink.send(JSON.stringify(view), String(view.seq));
      last = key;
      after = view.seq;
      if (feed.ended(view)) return;
    }
  }
}
