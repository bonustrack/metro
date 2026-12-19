import { describe, expect, test } from 'bun:test';
import type { LiveView } from '@metro-labs/client/api/chat-turns';
import { ForbiddenError, HttpError } from '@metro-labs/client/api/client';
import type { ChatPerson } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { postAnswerer, replyAnswerer } from '../src/lib/chat-askers.ts';
import { LiveFollow } from '../src/lib/chat-live.ts';
import { dockState, TurnWatch, type LiveTurn, type TurnApi } from '../src/lib/chat-turn.ts';
import { CHAT_WATCH_SINCE, WATCH_API, watchAllowed } from '../src/lib/chat-watch.ts';
import { turnApi, turnView } from './chat-fixtures.ts';

const STALE = 'This chat needs a fresh ticket from metro.box. Reload the chat.';
const live = (version: string | null, state: ServerStatus['state'] = 'live'): ServerStatus => ({ state, version, owner: null });
const view = (seq: number): LiveView => ({ seq, alive: true, workers: [], post: null });

interface Watched {
  shown: LiveTurn[];
  tickets: string[];
  refused: number;
  done: Promise<void>;
}

function watchAsReader(api: Partial<TurnApi>): Watched {
  const run: Watched = { shown: [], tickets: [], refused: 0, done: Promise.resolve() };
  const full = turnApi({ ...api, poll: (host, turn, ticket, after, signal) => { run.tickets.push(ticket); return api.poll === undefined ? Promise.reject(new ForbiddenError(STALE)) : api.poll(host, turn, ticket, after, signal); } });
  const watch = new TurnWatch({ api: full, host: 'ann.agents.metro.box', chat: 'chat0000001', message: 'msg00000001', sentAt: Date.now(), ticket: () => 'watch.one', onChange: (turn) => { run.shown.push(turn); }, onDone: () => undefined, onStopFailed: () => undefined, onRefused: () => { run.refused += 1; }, signal: new AbortController().signal });
  run.done = watch.run();
  return run;
}

describe('the box version that takes a watch ticket', () => {
  test('a live box from the first version that takes it, or one whose version is unknown, is watched', () => {
    expect(CHAT_WATCH_SINCE).toBe('0.1.0-beta.402');
    expect(watchAllowed(live('0.1.0-beta.402'))).toBe(true);
    expect(watchAllowed(live('0.1.0-beta.410'))).toBe(true);
    expect(watchAllowed(live(null))).toBe(true);
  });

  test('an older box, a box that is not live, or a status still loading is never called', () => {
    expect(watchAllowed(live('0.1.0-beta.401'))).toBe(false);
    expect(watchAllowed(live('0.1.0-beta.402', 'offline'))).toBe(false);
    expect(watchAllowed(live('0.1.0-beta.402', 'stopped'))).toBe(false);
    expect(watchAllowed(undefined)).toBe(false);
  });
});

describe('a reader watching a reply', () => {
  test('a refusal gets one fresh watch ticket, and a second refusal ends the watch quietly, with no error shown and no loop', async () => {
    let renewed = 0;
    const run = watchAsReader({ renew: () => { renewed += 1; return Promise.resolve('watch.two'); } });
    await run.done;
    expect(run.tickets).toEqual(['watch.one', 'watch.two']);
    expect(renewed).toBe(1);
    expect(run.refused).toBe(1);
    expect(run.shown.some((turn) => turn.phase === 'failed')).toBe(false);
  });

  test('a reader reads the reply as it grows with the watch ticket, and a box that is down is not a refusal', async () => {
    let polls = 0;
    const run = watchAsReader({ poll: () => (polls++ === 0 ? Promise.reject(new HttpError('down', 502)) : Promise.resolve(turnView({ done: true, state: 'done', delivery: 'saved', parts: [{ type: 'text', text: 'Hi' }] }))) });
    await run.done;
    expect(run.refused).toBe(0);
    expect(run.shown.at(-1)).toMatchObject({ phase: 'done', parts: [{ type: 'text', text: 'Hi' }] });
  });

  test('the reader’s calls never send, stop, upload or send again, and the stop button is never offered', async () => {
    for (const refused of [WATCH_API.send('h', 't', 'x'), WATCH_API.stop('h', 'm', 't'), WATCH_API.resend('c', 'm')]) await expect(refused).rejects.toThrow('You can read this chat, not write in it.');
    const going: LiveTurn = { phase: 'live', parts: [], state: null, error: null, delivery: 'pending', again: 'send', answers: [] };
    expect(dockState(going, true, true, true).stoppable).toBe(false);
    expect(dockState(going, true, true).stoppable).toBe(true);
  });
});

describe('a reader following the live view', () => {
  function follow(answers: (() => Promise<LiveView>)[], renew: () => Promise<string>): { tickets: string[]; refused: () => number; run: Promise<void>; stop: () => void } {
    const control = new AbortController();
    const tickets: string[] = [];
    let refused = 0;
    const reader = new LiveFollow({
      host: 'ann.agents.metro.box',
      ticket: () => 'watch.one',
      streams: () => false,
      signal: control.signal,
      stream: () => Promise.reject(new Error('no stream')),
      poll: (_host, ticket) => {
        tickets.push(ticket);
        return answers.shift()?.() ?? new Promise<LiveView>(() => undefined);
      },
      apply: (_last, next) => next,
      watch: { renew, refused: () => { refused += 1; } },
    });
    return { tickets, refused: () => refused, run: reader.run(), stop: () => { control.abort(); } };
  }

  test('a refusal renews once, and a refusal right after ends the follow for good', async () => {
    const refusal = (): Promise<LiveView> => Promise.reject(new ForbiddenError(STALE));
    const run = follow([refusal, refusal, () => Promise.resolve(view(1))], () => Promise.resolve('watch.two'));
    await run.run;
    expect(run.tickets).toEqual(['watch.one', 'watch.two']);
    expect(run.refused()).toBe(1);
  });

  test('a renewed ticket keeps the follow going', async () => {
    const run = follow([() => Promise.reject(new ForbiddenError(STALE)), () => Promise.resolve(view(1))], () => Promise.resolve('watch.two'));
    for (let tick = 0; tick < 50 && run.tickets.length < 3; tick += 1) await new Promise((resolve) => setTimeout(resolve, 1));
    run.stop();
    expect(run.tickets).toEqual(['watch.one', 'watch.two', 'watch.two']);
    expect(run.refused()).toBe(0);
  });
});

describe('who answers in a chat the person only reads', () => {
  const SAM: ChatPerson = { id: 'user_01SAM', name: 'Sam Sales', email: 'sam@acme.test', picture: null };

  test('a reader reads who answers instead of the buttons, and a writer keeps today’s rule', () => {
    const asked = { asker: SAM.id, status: live('0.1.0-beta.402') };
    expect(replyAnswerer({ ...asked, reads: true }, SAM.id, [SAM])).toBe('You can read this chat. Only people who write in it answer.');
    expect(postAnswerer({ reads: true })).toBe('You can read this chat. Only people who write in it answer.');
    expect(replyAnswerer({ ...asked, reads: false }, SAM.id, [SAM])).toBeNull();
    expect(replyAnswerer({ ...asked, reads: false }, 'user_01ANA', [SAM])).toBe('Only Sam Sales can answer this.');
    expect(postAnswerer({ reads: false })).toBeNull();
  });
});
