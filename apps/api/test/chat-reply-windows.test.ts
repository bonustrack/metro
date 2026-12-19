import { describe, expect, test } from 'bun:test';
import type { HeldModel, ReplyModelRow } from '@metro-labs/connectors/db/model-calls';
import { gathered, REPLY_SETTLE_MS, replyModelsOf, replyWindows } from '../src/chats/reply-models.ts';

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

describe('which model was held through a reply', () => {
  const windows = [{ message: 'r1', after: AT, until: AT + 100 }, { message: 'r2', after: AT + 100, until: AT + 200 }];
  const opus = (message: string): ReplyModelRow => ({ message, model: 'claude-opus-5-5', connection: 'conn0000002', limited: false });
  const astra = (connection: string, until: number | null, kind: HeldModel['kind'] = 'limit'): HeldModel => ({ model: 'gpt-6.3-astra', connection, until, kind });
  const fable: HeldModel = { model: 'claude-fable-5-1', connection: 'conn0000002', until: AT + 60_000, kind: 'limit' };

  test('a model every call of the reply skipped is named with its kind and the time its soonest account comes back, as the newest hold the reply saw', () => {
    const holds = [
      { message: 'r1', held: [astra('conn0000001', AT + 7_200_000), astra('conn0000003', AT + 60_000), fable] },
      { message: 'r1', held: [astra('conn0000001', AT + 7_200_000), astra('conn0000003', AT + 120_000)] },
    ];
    expect(gathered([opus('r1')], holds, windows)).toEqual([
      { message: 'r1', used: [{ model: 'claude-opus-5-5', connection: 'conn0000002' }], limited: [], held: [{ model: 'gpt-6.3-astra', until: AT + 120_000, kind: 'limit' }] },
    ]);
  });

  test('a model one call did not skip, a reply with no list (an older gateway), and a list of nothing name no model; a hold with no time keeps its kind', () => {
    const holds = [
      { message: 'r1', held: [astra('conn0000001', AT + 60_000)] },
      { message: 'r1', held: [] },
      { message: 'r2', held: [astra('conn0000001', null, 'sign-in')] },
    ];
    expect(gathered([opus('r1'), opus('r2')], holds, windows).map((one) => [one.message, one.held])).toEqual([
      ['r1', []],
      ['r2', [{ model: 'gpt-6.3-astra', until: null, kind: 'sign-in' }]],
    ]);
    expect(gathered([opus('r1')], [], windows)).toEqual([{ message: 'r1', used: [{ model: 'claude-opus-5-5', connection: 'conn0000002' }], limited: [], held: [] }]);
    expect(gathered([], holds, windows)).toEqual([]);
  });

  test('two calls holding the model until the same time for different reasons give the same answer whatever order the rows come back in', () => {
    const holds = [
      { message: 'r1', held: [astra('conn0000001', AT + 60_000, 'limit')] },
      { message: 'r1', held: [astra('conn0000003', AT + 60_000, 'sign-in')] },
      { message: 'r1', held: [astra('conn0000001', AT + 60_000, 'error')] },
    ];
    const answer = [{ model: 'gpt-6.3-astra', until: AT + 60_000, kind: 'sign-in' }];
    expect(gathered([opus('r1')], holds, windows)[0]?.held).toEqual(answer);
    expect(gathered([opus('r1')], [...holds].reverse(), windows)[0]?.held).toEqual(answer);
    expect(gathered([opus('r1')], [holds[2], holds[0], holds[1]].flatMap((one) => one ?? []), windows)[0]?.held).toEqual(answer);
  });

  test('a database that fails answers no models, so the chat shows without the line instead of failing', async () => {
    const down = new Proxy({}, { get: () => () => { throw new Error('database down'); } });
    const rows = [user('m1', AT), reply('r1', 'm1', AT + 10)] as Parameters<typeof replyModelsOf>[2];
    expect(await replyModelsOf(down as Parameters<typeof replyModelsOf>[0], { owner: 'org', agent: 'agent', id: 'chat' } as Parameters<typeof replyModelsOf>[1], rows, LATER)).toEqual([]);
  });
});
