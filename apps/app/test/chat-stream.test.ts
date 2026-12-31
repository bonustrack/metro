import { describe, expect, test } from 'bun:test';
import { ForbiddenError, HttpError } from '@metro-labs/client/api/client';
import { pollLive, streamLive, type LiveView, type StreamHandlers, type TurnView } from '@metro-labs/client/api/chat-turns';
import { StreamUnavailableError } from '@metro-labs/client/api/event-stream';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { signedIn } from '../../../packages/client/test/fetch-fixture.ts';
import { LiveFollow, liveWatch, streamAllowed } from '../src/lib/chat-live.ts';
import { TurnWatch, type LiveTurn } from '../src/lib/chat-turn.ts';
import { turnApi } from './chat-fixtures.ts';

const view = (extra: Partial<TurnView>): TurnView => ({ seq: 1, delivery: 'pending', events: [], parts: null, done: false, state: null, error: null, answers: ['msg00000001'], queued: [], ...extra });
const text = (n: number, d: string): TurnView['events'][number] => ({ t: 'delta', n, d });
const FIRST = Number.MAX_SAFE_INTEGER;

type Opened = (handlers: StreamHandlers<TurnView>, ticket: string) => Promise<void>;

interface Run {
  shown: LiveTurn[];
  asked: string[];
  done: Promise<void>;
}

function watch(streams: Opened[], polls: TurnView[], on = true): Run {
  const shown: LiveTurn[] = [];
  const asked: string[] = [];
  const api = turnApi({
    poll: (_host, _turn, ticket, after) => {
      asked.push(`poll ${ticket} ${String(after)}`);
      const next = polls.shift();
      return next === undefined ? Promise.reject(new Error('no poll left')) : Promise.resolve(next);
    },
    stream: (_host, _turn, ticket, after, _signal, handlers) => {
      asked.push(`stream ${ticket} ${String(after)}`);
      const next = streams.shift();
      return next === undefined ? Promise.reject(new Error('no stream left')) : next(handlers, ticket);
    },
  });
  const watcher = new TurnWatch({ api, host: 'box.ts.net', chat: 'chat0000001', message: 'msg00000001', sentAt: Date.now(), ticket: () => 'view', streams: () => on, onChange: (turn) => { shown.push(turn); }, onDone: () => undefined, onStopFailed: () => undefined, signal: new AbortController().signal });
  return { shown, asked, done: watcher.run() };
}

const sends = (...views: TurnView[]): Opened => (handlers) => {
  handlers.onOpen?.();
  for (const one of views) if (!handlers.onView(one)) break;
  return Promise.resolve();
};

const textOf = (turn: LiveTurn | undefined): string => (turn?.parts ?? []).map((part) => (part.type === 'text' ? part.text : '')).join('');

describe('a live reply read from the stream', () => {
  test('each change shows as it comes, a stream that ends early opens again after the last id, and the saved reply ends it', async () => {
    const run = watch([
      sends(view({ seq: 0, parts: [] }), view({ seq: 1, events: [{ t: 'part', n: 0, part: { type: 'text', text: 'Hel' } }] })),
      sends(view({ seq: 2, events: [text(0, 'lo')] }), view({ seq: 3, events: [{ t: 'done', state: 'done', error: null }], done: true, state: 'done', delivery: 'saved' })),
    ], []);
    await run.done;
    expect(run.asked).toEqual([`stream view ${String(FIRST)}`, 'stream view 1']);
    expect(run.shown.map((turn) => [turn.phase, textOf(turn)])).toEqual([['live', ''], ['live', 'Hel'], ['live', 'Hello'], ['done', 'Hello']]);
  });

  test('a stream that cannot be opened falls back to the long poll for the rest of the reply', async () => {
    for (const refusal of [new StreamUnavailableError(), new HttpError('busy', 429), new Error('Failed to reach Metro.')]) {
      const run = watch([() => Promise.reject(refusal)], [view({ seq: 1, events: [{ t: 'part', n: 0, part: { type: 'text', text: 'Hi' } }] }), view({ seq: 2, done: true, state: 'done', delivery: 'saved' })]);
      await run.done;
      expect(run.asked).toEqual([`stream view ${String(FIRST)}`, `poll view ${String(FIRST)}`, 'poll view 1']);
      expect(textOf(run.shown.at(-1))).toBe('Hi');
    }
  });

  test('a stale ticket at the door gets a fresh one and the stream opens again with it, and a box too old is never streamed', async () => {
    const run = watch([() => Promise.reject(new ForbiddenError('This chat needs a fresh ticket from metro.box. Reload the chat.')), sends(view({ seq: 1, done: true, state: 'done', delivery: 'saved' }))], []);
    await run.done;
    expect(run.asked).toEqual([`stream view ${String(FIRST)}`, `stream fresh ${String(FIRST)}`]);
    const old = watch([], [view({ seq: 1, done: true, state: 'done', delivery: 'saved' })], false);
    await old.done;
    expect(old.asked).toEqual([`poll view ${String(FIRST)}`]);
  });

  test('the stream is used only for a live box on a version that has it', () => {
    const status = (version: string, state: ServerStatus['state'] = 'live'): ServerStatus => ({ state, version, owner: null });
    expect(streamAllowed(status('0.1.0-beta.390'))).toBe(true);
    expect(streamAllowed(status('0.1.0-beta.389'))).toBe(false);
    expect(streamAllowed(status('0.1.0-beta.391', 'offline'))).toBe(false);
    expect(streamAllowed(undefined)).toBe(false);
  });
});

describe('the live view of a chat read from the stream', () => {
  signedIn();

  for (const streams of [true, false]) {
    test(`a writer renews a stale ${streams ? 'stream' : 'poll'} ticket and sees the browser open and close without losing the cursor`, async () => {
      const host = 'box.example';
      const chat = 'chat0000001';
      const path = streams ? '/api/chat/live/stream' : '/api/chat/live';
      const control = new AbortController();
      const asked: unknown[] = [];
      const shown: (string | undefined)[] = [];
      let ticket = 'old';
      const live = (seq: number, browser?: string): Response => {
        const body = { seq, alive: true, workers: [], post: null, browser };
        return streams ? new Response(`data: ${JSON.stringify(body)}\n\n`, { headers: { 'content-type': 'text/event-stream' } }) : Response.json(body);
      };
      const replies = [live(3), Response.json({ error: 'Ticket expired' }, { status: 403 }), Response.json({ ticket: 'fresh' }), live(4, 'browser0001'), live(5)];
      globalThis.fetch = (url, init) => {
        asked.push([new URL(String(url)).pathname, typeof init?.body === 'string' ? JSON.parse(init.body) : null]);
        return Promise.resolve(replies.shift() ?? Response.error());
      };
      const follow = new LiveFollow({
        host, ticket: () => ticket, streams: () => streams, signal: control.signal, stream: streamLive, poll: pollLive, watch: liveWatch(host, chat, false),
        apply: (_last, next) => {
          shown.push(next.browser);
          if (next.browser) ticket = 'newer';
          if (next.seq === 5) control.abort();
          return next;
        },
      });
      await follow.run();
      expect(asked).toEqual([
        [path, { ticket: 'old', after: -1 }], [path, { ticket: 'old', after: 3 }], [`/api/chats/${chat}/ticket`, null],
        [path, { ticket: 'fresh', after: 3 }], [path, { ticket: 'newer', after: 4 }],
      ]);
      expect(shown).toEqual([undefined, 'browser0001', undefined]);
    });
  }

  test('it reconnects after the last view it read and falls back to the long poll when the stream cannot open', async () => {
    const control = new AbortController();
    const asked: string[] = [];
    const applied: number[] = [];
    const live = (seq: number): LiveView => ({ seq, alive: true, workers: [], post: null });
    const opens: ((handlers: StreamHandlers<LiveView>) => Promise<void>)[] = [
      (handlers) => {
        handlers.onOpen?.();
        handlers.onView(live(3));
        handlers.onView(live(4));
        return Promise.resolve();
      },
      () => Promise.reject(new StreamUnavailableError()),
    ];
    const follow = new LiveFollow({
      host: 'box.ts.net',
      watch: { renew: () => Promise.resolve('fresh') },
      ticket: () => 'view',
      streams: () => true,
      signal: control.signal,
      stream: (_host, _ticket, after, _signal, handlers) => {
        asked.push(`stream ${String(after)}`);
        return opens.shift()?.(handlers) ?? Promise.reject(new Error('none'));
      },
      poll: (_host, _ticket, after) => {
        asked.push(`poll ${String(after)}`);
        control.abort();
        return Promise.resolve(live(5));
      },
      apply: (_last, next) => {
        applied.push(next.seq);
        return next;
      },
    });
    await follow.run();
    expect(asked).toEqual(['stream -1', 'stream 4', 'poll 4']);
    expect(applied).toEqual([3, 4, 5]);
  });
});
