import type { IncomingMessage, ServerResponse } from 'node:http';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { openEventStream, type EventSink } from '@metro-labs/http/event-stream';
import type { Session } from '@metro-labs/http/user-token';
import type { ChatReach, LiveNotices, Notice } from './notices.js';

const PER_PERSON_MAX = 8;
const TOTAL_MAX = 2_000;
const BEAT_MS = 15_000;
const GATHER_MS = 50;
const PERSON_FULL = 'This person has too many live pages open. Try again once one is closed.';
const ALL_FULL = 'Metro has too many live pages open. Try again in a moment.';

export interface Listener {
  owner: string;
  session: Session;
  sink: EventSink;
}

export type ChatReaders = (owner: string, chat: string, users: readonly string[], before: readonly ChatReach[]) => Promise<ReadonlySet<string>>;

export interface HubOptions {
  readers: ChatReaders;
  perPerson?: number;
  total?: number;
  beatMs?: number;
  gatherMs?: number;
  now?: () => number;
}

export class LiveHub implements LiveNotices {
  private readonly listeners = new Set<Listener>();
  private pending = new Map<string, Map<string, ChatReach[]>>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly opts: HubOptions) {}

  get count(): number {
    return this.listeners.size;
  }

  owners(): Set<string> {
    return new Set([...this.listeners].map((listener) => listener.owner));
  }

  listenersOf(owner: string): Listener[] {
    return [...this.listeners].filter((listener) => listener.owner === owner);
  }

  serve(req: IncomingMessage, res: ServerResponse, session: Session, owner: string): void {
    const mine = [...this.listeners].filter((listener) => listener.session.userId === session.userId).length;
    if (mine >= (this.opts.perPerson ?? PER_PERSON_MAX)) throw new ApiError(PERSON_FULL, 429);
    if (this.listeners.size >= (this.opts.total ?? TOTAL_MAX)) throw new ApiError(ALL_FULL, 429);
    const left = session.expiresAt - (this.opts.now ?? Date.now)();
    if (left <= 0) throw new ApiError('unauthorized', 401);
    const sink = openEventStream(req, res, 'live');
    const listener: Listener = { owner, session, sink };
    this.listeners.add(listener);
    sink.comment('open');
    const beat = setInterval(() => {
      sink.comment('beat');
    }, this.opts.beatMs ?? BEAT_MS);
    const expiry = setTimeout(sink.end, left);
    sink.gone
      .then(() => {
        clearInterval(beat);
        clearTimeout(expiry);
        this.listeners.delete(listener);
      })
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'live: a closed stream could not be let go');
      });
  }

  deliver(owner: string, notice: Notice, who: (listener: Listener) => boolean): void {
    const data = JSON.stringify(notice);
    for (const listener of this.listenersOf(owner)) if (who(listener)) listener.sink.send(data);
  }

  chat(owner: string, chat: string, before?: ChatReach): void {
    if (this.listenersOf(owner).length === 0) return;
    const chats = this.pending.get(owner) ?? new Map<string, ChatReach[]>();
    this.pending.set(owner, chats);
    chats.set(chat, [...(chats.get(chat) ?? []), ...(before === undefined ? [] : [before])]);
    this.timer ??= setTimeout(() => {
      this.flush().catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'live: chat changes could not be sent');
      });
    }, this.opts.gatherMs ?? GATHER_MS);
  }

  person(owner: string, user: string): void {
    this.deliver(owner, { t: 'chats' }, (listener) => listener.session.userId === user);
  }

  everyone(owner: string): void {
    this.deliver(owner, { t: 'chats', tags: true }, () => true);
  }

  routines(owner: string): void {
    this.deliver(owner, { t: 'routines' }, () => true);
  }

  endAll(): void {
    for (const listener of [...this.listeners]) listener.sink.end();
  }

  endSession(sessionId: string): void {
    for (const listener of [...this.listeners]) if (listener.session.sessionId === sessionId) listener.sink.end();
  }

  private async flush(): Promise<void> {
    this.timer = null;
    const batch = this.pending;
    this.pending = new Map();
    await Promise.all([...batch].flatMap(([owner, chats]) => [...chats].map(([chat, before]) => this.flushChat(owner, chat, before))));
  }

  private async flushChat(owner: string, chat: string, before: readonly ChatReach[]): Promise<void> {
    const users = [...new Set(this.listenersOf(owner).map((listener) => listener.session.userId))];
    if (users.length === 0) return;
    try {
      const readers = await this.opts.readers(owner, chat, users, before);
      this.deliver(owner, { t: 'chat', chat }, (listener) => readers.has(listener.session.userId));
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'live: who may read a changed chat could not be read, so nobody was told');
    }
  }
}
