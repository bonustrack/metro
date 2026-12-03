import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.ts';
import { sendTurn } from '../src/api/chat-turns.js';
import { installTestAccount } from './account-fixture.js';

const realFetch = globalThis.fetch;
let bodies: unknown[] = [];
let answer: unknown = { turn: 'msg00000001' };

beforeEach(() => {
  clearAccount();
  installTestAccount();
  bodies = [];
  answer = { turn: 'msg00000001' };
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return Promise.resolve(new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } }));
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  clearAccount();
});

describe('a turn start carries the effort the person chose', () => {
  test('the effort and the model go in the body only when one is chosen', async () => {
    const model = { connection: 'connAAAAAAA', model: 'gpt-6.3' };
    await sendTurn('emma.ts.net', 'send.ticket.sig', 'hi', { effort: 'high' });
    await sendTurn('emma.ts.net', 'send.ticket.sig', 'hi');
    await sendTurn('emma.ts.net', 'send.ticket.sig', 'hi', { model });
    expect(bodies).toEqual([{ ticket: 'send.ticket.sig', text: 'hi', effort: 'high' }, { ticket: 'send.ticket.sig', text: 'hi' }, { ticket: 'send.ticket.sig', text: 'hi', model }]);
  });
});

describe('a turn start a box queued', () => {
  test('a message the box keeps waiting is accepted, and an older box answer reads as started', async () => {
    answer = { turn: 'msg00000002', queued: true };
    expect(await sendTurn('emma.ts.net', 'send.ticket.sig', 'and this')).toEqual({ turn: 'msg00000002', queued: true });
    answer = { turn: 'msg00000003' };
    expect(await sendTurn('emma.ts.net', 'send.ticket.sig', 'hi')).toEqual({ turn: 'msg00000003', queued: false });
    answer = { queued: true };
    let refused = false;
    await sendTurn('emma.ts.net', 'send.ticket.sig', 'hi').catch(() => { refused = true; });
    expect(refused).toBe(true);
  });
});
