import { describe, expect, test } from 'bun:test';
import { REPLY_SETTLE_MS, replyWindows } from '../src/chats/reply-models.ts';

const AT = Date.parse('2026-12-19T09:00:00.000Z');
const LATER = AT + 60_000;

type Row = Parameters<typeof replyWindows>[0][number];

const user = (id: string, at: number): Row => ({ id, role: 'user', replyTo: null, at });
const reply = (id: string, replyTo: string | null, at: number): Row => ({ id, role: 'assistant', replyTo, at });
const note = (id: string, role: 'event' | 'aside', at: number): Row => ({ id, role, replyTo: null, at });

describe('the time of each reply', () => {
  test('a reply runs from its message to the moment it was kept, and a queued message starts after the reply before it', () => {
    const rows = [user('m1', AT), user('m2', AT + 5), reply('r1', 'm1', AT + 10), reply('r2', 'm2', AT + 20)];
    expect(replyWindows(rows, LATER)).toEqual([
      { message: 'r1', after: AT, until: AT + 10 },
      { message: 'r2', after: AT + 10, until: AT + 20 },
    ]);
  });

  test('a post gets no time of its own, and the next reply starts after it; events and asides change nothing', () => {
    const rows = [user('m1', AT), reply('r1', 'm1', AT + 10), reply('p1', null, AT + 30), note('e1', 'event', AT + 35), note('a1', 'aside', AT + 36), user('m2', AT + 32), reply('r2', 'm2', AT + 40)];
    expect(replyWindows(rows, LATER)).toEqual([
      { message: 'r1', after: AT, until: AT + 10 },
      { message: 'r2', after: AT + 32, until: AT + 40 },
    ]);
  });

  test('replies follow the time they were kept, so a message sent again later gets its own time after the others', () => {
    const rows = [user('m1', AT), user('m2', AT + 5), reply('r2', 'm2', AT + 20), reply('r1', 'm1', AT + 50)];
    expect(replyWindows(rows, LATER)).toEqual([
      { message: 'r2', after: AT + 5, until: AT + 20 },
      { message: 'r1', after: AT + 20, until: AT + 50 },
    ]);
  });

  test('a reply kept less than the settle time ago, or whose message is not on the page, gets none yet', () => {
    const rows = [reply('r0', 'gone', AT), user('m1', AT + 1), reply('r1', 'm1', AT + 10), user('m2', AT + 11), reply('r2', 'm2', AT + 20)];
    expect(replyWindows(rows, AT + 20 + REPLY_SETTLE_MS - 1)).toEqual([{ message: 'r1', after: AT + 1, until: AT + 10 }]);
    expect(replyWindows(rows, AT + 20 + REPLY_SETTLE_MS).map((one) => one.message)).toEqual(['r1', 'r2']);
  });

  test('a reply kept before its own message never gets a time that runs backwards', () => {
    expect(replyWindows([user('m1', AT + 10), reply('r1', 'm1', AT)], LATER)).toEqual([{ message: 'r1', after: AT, until: AT }]);
  });
});
