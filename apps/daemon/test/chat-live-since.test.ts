import { describe, expect, test } from 'bun:test';
import { ChatLive, workersOf } from '../src/chat/live.ts';

const CHAT = 'chat0000001';

describe('a live worker carries when it started', () => {
  test('the first report stamps it, later reports keep it, and a new worker gets its own time', () => {
    let clock = 1_000;
    const live = new ChatLive(undefined, () => clock);
    live.workers(CHAT, workersOf([{ id: 'toolu_w1', steps: 1 }]));
    expect(live.view(CHAT).workers).toEqual([{ id: 'toolu_w1', steps: 1, since: 1_000 }]);
    clock = 5_000;
    live.workers(CHAT, workersOf([{ id: 'toolu_w1', steps: 4 }, { id: 'toolu_w2' }]));
    expect(live.view(CHAT).workers).toEqual([{ id: 'toolu_w1', steps: 4, since: 1_000 }, { id: 'toolu_w2', since: 5_000 }]);
  });

  test('a worker that left and came back starts again, and the chat process cannot set the time', () => {
    let clock = 1_000;
    const live = new ChatLive(undefined, () => clock);
    live.workers(CHAT, workersOf([{ id: 'toolu_w1', since: 1 }]));
    expect(live.view(CHAT).workers).toEqual([{ id: 'toolu_w1', since: 1_000 }]);
    live.workers(CHAT, []);
    clock = 9_000;
    live.workers(CHAT, workersOf([{ id: 'toolu_w1' }]));
    expect(live.view(CHAT).workers).toEqual([{ id: 'toolu_w1', since: 9_000 }]);
  });
});

describe('a live worker carries its latest note', () => {
  test("a worker's latest note passes to the page clipped, and a blank or odd one is dropped", () => {
    const live = new ChatLive(undefined, () => 1_000);
    live.workers(CHAT, workersOf([{ id: 'toolu_w1', steps: 2, now: 'Bash ls', thought: 'Checking the logs next.' }, { id: 'toolu_w2', thought: 'z'.repeat(500) }, { id: 'toolu_w3', thought: ' ' }, { id: 'toolu_w4', thought: 4 }]));
    const [first, second, ...rest] = live.view(CHAT).workers;
    expect(first).toEqual({ id: 'toolu_w1', steps: 2, now: 'Bash ls', thought: 'Checking the logs next.', since: 1_000 });
    expect(second?.thought).toHaveLength(200);
    expect(rest).toEqual([{ id: 'toolu_w3', since: 1_000 }, { id: 'toolu_w4', since: 1_000 }]);
  });
});
