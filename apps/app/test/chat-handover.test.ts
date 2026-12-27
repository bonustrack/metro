import { beforeEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatFile } from '@metro-labs/core/chat';
import { ForbiddenError, HttpError } from '@metro-labs/client/api/client';
import { signedIn } from '../../../packages/client/test/fetch-fixture.ts';
import { handQueued } from '../src/lib/chat-handover.ts';
import { sendChatMessage } from '../src/lib/chat-queries.ts';
import { hasSend, leftForWatch, rememberSend } from '../src/lib/chat-sends.ts';
import { TurnWatch, type LiveTurn, type TurnApi } from '../src/lib/chat-turn.ts';
import { holdFiles } from '../src/lib/chat-uploads.ts';
import { turnApi } from './chat-fixtures.ts';

signedIn();

const HOST = 'emma.example';
const turns: unknown[] = [];

const answer = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const stored = (id: string, text: string): unknown => ({ id, seq: 1, role: 'user', author: 'ann', replyTo: null, answeredBy: null, at: Date.now(), text, files: [], model: null, reply: null });

function serve(message: string, aside = false): void {
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    if (url.endsWith('/messages')) return Promise.resolve(answer({ message: { ...(stored(message, 'hi') as object), aside }, ticket: 'send-ticket' }));
    if (url.endsWith('/api/chat/turns')) {
      turns.push(body);
      return Promise.resolve(answer({ turn: message, queued: false }));
    }
    return Promise.resolve(answer({}, 404));
  }) as unknown as typeof fetch;
}

const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 20); });

describe('a message sent from a chat the person leaves at once', () => {
  beforeEach(() => { turns.length = 0; });

  test('is delivered exactly once with no chat open', async () => {
    serve('msgAway0001');
    await sendChatMessage(new QueryClient(), HOST, 'chatAWAY001', 'hi');
    await settle();
    expect(turns).toEqual([{ ticket: 'send-ticket', text: 'hi' }]);
  });

  test('starts no reply when it was said to another person', async () => {
    serve('msgAway0002', true);
    await sendChatMessage(new QueryClient(), HOST, 'chatAWAY002', 'hi');
    await settle();
    expect(turns).toEqual([]);
  });
});

interface Gate {
  open: () => void;
  shut: Promise<void>;
}

function gate(): Gate {
  let open: () => void = () => undefined;
  const shut = new Promise<void>((resolve) => { open = resolve; });
  return { open, shut };
}

function box(api: Partial<TurnApi> = {}): { api: TurnApi; calls: string[] } {
  const calls: string[] = [];
  const base = turnApi(api);
  return {
    calls,
    api: {
      ...base,
      send: (...sent) => { calls.push(`send ${sent[1]} ${sent[2]}`); return base.send(...sent); },
      upload: (...put) => { calls.push(`put ${put[2]}`); return base.upload(...put); },
      stop: (...stopped) => { calls.push(`stop ${stopped[1]}`); return base.stop(...stopped); },
    },
  };
}

function openChat(api: TurnApi, chat: string, message: string): { shown: LiveTurn[]; watch: TurnWatch; done: Promise<void>; leave: () => void } {
  const shown: LiveTurn[] = [];
  const left = new AbortController();
  const watch = new TurnWatch({ api, host: HOST, chat, message, sentAt: Date.now(), ticket: () => 'view', onChange: (turn) => { shown.push(turn); }, onDone: () => undefined, onStopFailed: () => undefined, signal: left.signal });
  return { shown, watch, done: watch.run(), leave: () => { left.abort(); } };
}

const phases = (shown: readonly LiveTurn[]): string[] => shown.map((turn) => turn.phase);

describe('a chat opened while its message is handed over elsewhere', () => {
  test('follows that hand-over, from starting to live, and sends nothing itself', async () => {
    const held = gate();
    const { api, calls } = box({ send: async () => { await held.shut; return { turn: 'msgJoin0001', queued: false }; } });
    rememberSend('msgJoin0001', 'send-ticket', 'hi');
    const handed = handQueued({ api, host: HOST, chat: 'chatJOIN001', message: 'msgJoin0001' });
    await settle();
    const page = openChat(api, 'chatJOIN001', 'msgJoin0001');
    expect(phases(page.shown)).toEqual(['starting']);
    held.open();
    await Promise.all([handed, page.done]);
    expect(phases(page.shown)).toEqual(['starting', 'live', 'done']);
    expect(calls).toEqual(['send send-ticket hi']);
  });

  test('shows its failure with Try again, and Stop pressed meanwhile is sent once the box has the message', async () => {
    const down = gate();
    const failing = box({ send: async () => { await down.shut; throw new HttpError('Failed to reach the agent.', 500); } });
    rememberSend('msgJoin0002', 'send-ticket', 'hi');
    const refused = handQueued({ api: failing.api, host: HOST, chat: 'chatJOIN002', message: 'msgJoin0002' }).catch((err: unknown) => err);
    await settle();
    const page = openChat(failing.api, 'chatJOIN002', 'msgJoin0002');
    down.open();
    await Promise.all([refused, page.done]);
    expect(page.shown.at(-1)).toMatchObject({ phase: 'failed', again: 'send', error: 'Failed to reach the agent.' });
    expect(hasSend('msgJoin0002')).toBe(false);

    const held = gate();
    const { api, calls } = box({ send: async () => { await held.shut; return { turn: 'msgJoin0003', queued: false }; } });
    rememberSend('msgJoin0003', 'send-ticket', 'hi');
    const handed = handQueued({ api, host: HOST, chat: 'chatJOIN002', message: 'msgJoin0003' });
    await settle();
    const stopped = openChat(api, 'chatJOIN002', 'msgJoin0003');
    stopped.watch.requestStop();
    stopped.leave();
    expect(calls).toEqual(['send send-ticket hi']);
    held.open();
    await Promise.all([handed, stopped.done]);
    expect(calls).toEqual(['send send-ticket hi', 'stop msgJoin0003']);
  });
});

describe('a hand-over that failed with no chat open', () => {
  test('waits for the chat to open, holds the messages after it, and goes again with a fresh ticket', async () => {
    let down = true;
    const { api, calls } = box({
      send: (_host, ticket) => {
        if (down) return Promise.reject(new HttpError('Failed to reach the agent.', 500));
        return ticket === 'resent' ? Promise.resolve({ turn: 't', queued: false }) : Promise.reject(new ForbiddenError('expired'));
      },
    });
    const hand = (message: string): Promise<void> => handQueued({ api, host: HOST, chat: 'chatLEFT001', message });
    rememberSend('msgLeft0001', 'first', 'one');
    await expect(hand('msgLeft0001')).rejects.toThrow('Failed to reach the agent.');
    rememberSend('msgLeft0002', 'second', 'two');
    await hand('msgLeft0002');
    expect(calls).toEqual(['send first one']);
    expect([leftForWatch('msgLeft0001'), hasSend('msgLeft0002')]).toEqual([true, true]);
    down = false;
    const page = openChat(api, 'chatLEFT001', 'msgLeft0001');
    await page.done;
    expect(phases(page.shown)).toEqual(['starting', 'live', 'done']);
    expect(calls).toEqual(['send first one', 'send first one', 'send resent one']);
    expect(leftForWatch('msgLeft0001')).toBe(false);
  });

  test('keeps the files that did not arrive, and the chat shows them uploading first', async () => {
    const file: ChatFile = { id: 'fileLEFT001', name: 'a.pdf', type: 'application/pdf', size: 1 };
    let down = true;
    const { api, calls } = box({ upload: () => (down ? Promise.reject(new Error('Failed to reach the agent.')) : Promise.resolve()) });
    holdFiles('msgLeft0003', [{ file, picked: { key: 'k', name: 'a.pdf', type: 'application/pdf', size: 1, preview: null, body: () => Promise.resolve(new Blob(['a'])) } }]);
    rememberSend('msgLeft0003', 'send-ticket', 'look', [file]);
    await expect(handQueued({ api, host: HOST, chat: 'chatLEFT002', message: 'msgLeft0003' })).rejects.toThrow('Failed to reach the agent.');
    down = false;
    const page = openChat(api, 'chatLEFT002', 'msgLeft0003');
    await page.done;
    expect(phases(page.shown)).toEqual(['uploading', 'starting', 'live', 'done']);
    expect(calls).toEqual(['put fileLEFT001', 'put fileLEFT001', 'send send-ticket look']);
  });
});
