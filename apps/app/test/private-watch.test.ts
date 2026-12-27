import { expect, test } from 'bun:test';
import { signedIn } from '../../../packages/client/test/fetch-fixture.ts';
import { watchTurn } from '../src/lib/private-watch.ts';

signedIn();

const watched = (tokens: object): Promise<unknown> => {
  const view = { seq: 3, delivery: 'saved', events: [], parts: [{ type: 'text', text: 'Done.' }], done: true, state: 'done', error: null, ...tokens };
  globalThis.fetch = (() => Promise.resolve(Response.json(view))) as typeof fetch;
  return watchTurn('emma.example', 'msg00000001', () => Promise.resolve('ticket'), false, new AbortController().signal, () => undefined);
};

test('the reply of a private chat keeps the tokens the box counted, and none when the box does not say', async () => {
  const reply = { parts: [{ type: 'text', text: 'Done.' }], state: 'done', error: null };
  expect(await watched({ tokens: 12_400 })).toEqual({ ...reply, tokens: 12_400 });
  expect(await watched({})).toEqual(reply);
});
