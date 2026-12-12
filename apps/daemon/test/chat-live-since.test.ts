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
