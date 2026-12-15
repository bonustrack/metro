import { expect, test } from 'bun:test';
import { toLiveView } from '../src/api/chat-turns.js';

test('a live worker reads when it started, and anything else reads as unknown', () => {
  const view = toLiveView({ seq: 1, alive: true, workers: [{ id: 'toolu_w1', since: 1_797_000_000_000 }, { id: 'toolu_w2', since: 'soon' }, { id: 'toolu_w3', since: -5 }, { id: 'toolu_w4' }], post: null });
  expect(view.workers.map((worker) => worker.since)).toEqual([1_797_000_000_000, null, null, null]);
});

test('a live post reads when it began, and a box that does not say reads as unknown', () => {
  const post = { id: 'post0000001', parts: [], done: false, state: null, delivery: 'pending' };
  expect(toLiveView({ seq: 1, alive: true, workers: [], post: { ...post, since: 1_797_000_000_000 } }).post?.since).toBe(1_797_000_000_000);
  expect(toLiveView({ seq: 1, alive: true, workers: [], post }).post?.since).toBeNull();
});
