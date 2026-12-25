import { describe, expect, test } from 'bun:test';
import { ForbiddenError, HttpError, NotFoundError } from '@metro-labs/client/api/client';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { inOrder } from '../src/lib/chat-handover.ts';
import { nowAllowed, nowTarget, sendNow, type NowApi } from '../src/lib/chat-now.ts';
import { leaveForWatch, takeSend } from '../src/lib/chat-sends.ts';
import type { LiveTurn } from '../src/lib/chat-turn.ts';

const live = (extra: Partial<LiveTurn> = {}): LiveTurn => ({ phase: 'live', parts: [], state: null, error: null, delivery: 'pending', again: 'send', answers: ['a'], ...extra });
const status = (extra: Partial<ServerStatus>): ServerStatus => ({ state: 'live', version: '0.1.0-beta.424', owner: null, ...extra });
const ask = { chat: 'chatNow0001', host: 'box.example', ticket: 'old', message: 'b' };

describe('which boxes offer Send now', () => {
  test('a live box on beta.424 or later, an unknown version too, never an older or offline box', () => {
    expect(nowAllowed(status({}))).toBe(true);
    expect(nowAllowed(status({ version: null }))).toBe(true);
    expect(nowAllowed(status({ version: '0.1.0-beta.423' }))).toBe(false);
    expect(nowAllowed(status({ state: 'offline' }))).toBe(false);
    expect(nowAllowed(undefined)).toBe(false);
  });
});

describe('the message Send now shows under', () => {
  test('only the next message that waits, while the reply runs, and never one the reply already answers', () => {
    expect(nowTarget(['b', 'c'], live(), true)).toBe('b');
    expect(nowTarget(['b', 'c'], live({ answers: ['a', 'b'] }), true)).toBe('c');
    expect(nowTarget(['b', 'c'], live(), false)).toBeNull();
    expect(nowTarget([], live(), true)).toBeNull();
    for (const phase of ['idle', 'starting', 'waiting', 'done', 'missing', 'failed'] as const) expect(nowTarget(['b'], live({ phase }), true)).toBeNull();
  });

  test('none while the next message was not handed to the box', () => {
    leaveForWatch('chatNow0001', 'b', { ticket: 't', text: 'b', files: [] });
    expect(nowTarget(['b', 'c'], live(), true)).toBeNull();
    takeSend('b');
    expect(nowTarget(['b', 'c'], live(), true)).toBe('b');
  });
});

describe('Send now', () => {
  test('waits for the hand-over of the messages before it, then asks the box once', async () => {
    const order: string[] = [];
    let handed: () => void = () => undefined;
    const handOver = inOrder(ask.chat, () => new Promise<void>((resolve) => { handed = () => { order.push('handed'); resolve(); }; }));
    const api: NowApi = { now: (_host, message, ticket) => { order.push(`now ${message} ${ticket}`); return Promise.resolve(true); }, renew: () => Promise.resolve('new') };
    const sent = sendNow(ask, api);
    await Promise.resolve();
    expect(order).toEqual([]);
    handed();
    await handOver;
    expect(await sent).toBe(true);
    expect(order).toEqual(['handed', 'now b old']);
  });

  test('takes a fresh ticket once when the box refuses the old one', async () => {
    const seen: string[] = [];
    const api: NowApi = {
      now: (_host, _message, ticket) => {
        seen.push(ticket);
        return ticket === 'old' ? Promise.reject(new ForbiddenError('This chat needs a fresh ticket from metro.box. Reload the chat.')) : Promise.resolve(true);
      },
      renew: () => Promise.resolve('new'),
    };
    expect(await sendNow(ask, api)).toBe(true);
    expect(seen).toEqual(['old', 'new']);
  });

  test('a message the box no longer has is nothing to hurry, and any other failure is shown', async () => {
    const failing = (err: Error): NowApi => ({ now: () => Promise.reject(err), renew: () => Promise.resolve('new') });
    expect(await sendNow(ask, failing(new NotFoundError('The agent has no reply in progress for this message.')))).toBe(false);
    await expect(sendNow(ask, failing(new HttpError('down', 503)))).rejects.toThrow('down');
  });
});
