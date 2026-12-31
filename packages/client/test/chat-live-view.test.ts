import { expect, test } from 'bun:test';
import { toLiveView, toTurnView } from '../src/api/chat-turns.js';

test('a live browser is an opaque id only, never a supplied socket address or picture', () => {
  const live = { seq: 1, alive: true, workers: [], post: null };
  expect(toLiveView({ ...live, browser: 'browser0001', image: 'jpeg' })).toEqual({ ...live, browser: 'browser0001' });
  for (const browser of [null, undefined, 7, 'bad', 'wss://box/a', { id: 'browser0001' }]) expect(toLiveView({ ...live, browser })).toEqual(live);
});

test('a live worker reads when it started, and anything else reads as unknown', () => {
  const view = toLiveView({ seq: 1, alive: true, workers: [{ id: 'toolu_w1', since: 1_797_000_000_000 }, { id: 'toolu_w2', since: 'soon' }, { id: 'toolu_w3', since: -5 }, { id: 'toolu_w4' }], post: null });
  expect(view.workers.map((worker) => worker.since)).toEqual([1_797_000_000_000, null, null, null]);
});

test('a live post reads when it began, and a box that does not say reads as unknown', () => {
  const post = { id: 'post0000001', parts: [], done: false, state: null, delivery: 'pending' };
  expect(toLiveView({ seq: 1, alive: true, workers: [], post: { ...post, since: 1_797_000_000_000 } }).post?.since).toBe(1_797_000_000_000);
  expect(toLiveView({ seq: 1, alive: true, workers: [], post }).post?.since).toBeNull();
});

test('a reply and a post read the tokens they used, and a box that does not count them leaves them out', () => {
  const done = { seq: 2, delivery: 'saved', events: [], done: true, state: 'done' };
  expect(toTurnView({ ...done, tokens: 48_200 }).tokens).toBe(48_200);
  expect('tokens' in toTurnView(done)).toBe(false);
  const post = { id: 'post0000001', parts: [], done: true, state: 'done', delivery: 'saved' };
  expect(toLiveView({ seq: 1, alive: true, workers: [], post: { ...post, tokens: 900 } }).post?.tokens).toBe(900);
  expect(toLiveView({ seq: 1, alive: true, workers: [], post: { ...post, tokens: 'many' } }).post).not.toHaveProperty('tokens');
});

test('the live view of a private chat reads the models it used, and a box that does not send them leaves them out', () => {
  const view = { seq: 3, alive: true, workers: [], post: null };
  const main = { worker: null, parent: null, provider: 'anthropic', model: 'claude-opus-5-5', calls: 2, tokens: 8_700, micros: 41_000 };
  const worker = { ...main, worker: 'a03b6204f4db19114', provider: 'codex', model: 'gpt-6.1-sol', calls: 1 };
  expect(toLiveView({ ...view, models: [main, worker, { ...main, model: '' }, 'x'] }).models).toEqual([{ ...main, connection: null }, { ...worker, connection: null }]);
  for (const old of [view, { ...view, models: [] }, { ...view, models: 'none' }]) expect(toLiveView(old)).not.toHaveProperty('models');
});
