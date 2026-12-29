import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { PeersIndex, type tl } from '@mtcute/bun';
import { subscribeReactions } from '../src/reactions.ts';
import type { UserClient } from '../src/client.ts';

type Listener = (info: unknown) => void;

interface FakeEmitter {
  add: (l: Listener) => void;
  fire: (info: unknown) => void;
}

function fakeEmitter(): FakeEmitter {
  let listener: Listener | undefined;
  return {
    add: (l) => void (listener = l),
    fire: (info) => listener?.(info),
  };
}

function fakeClient(emitter: FakeEmitter): UserClient {
  const tg = { onRawUpdate: { add: emitter.add } };
  return {
    account: { id: 'default', session: 's' },
    tg,
  } as unknown as UserClient;
}

function reactionUpdate(
  recent: Array<Record<string, unknown>>,
  msgId = 42,
): unknown {
  return {
    update: {
      _: 'updateMessageReactions',
      peer: { _: 'peerUser', userId: 111 },
      msgId,
      reactions: { _: 'messageReactions', results: [], recentReactions: recent },
    },
    peers: new PeersIndex(),
  };
}

function aggregateUpdate(
  results: Array<Record<string, unknown>>,
  msgId = 50,
): unknown {
  return {
    update: {
      _: 'updateMessageReactions',
      peer: { _: 'peerUser', userId: 111 },
      msgId,
      reactions: { _: 'messageReactions', results, recentReactions: [] },
    },
    peers: new PeersIndex(),
  };
}

const count = (
  emoticon: string,
  n: number,
  chosenOrder?: number,
): Record<string, unknown> => ({
  _: 'reactionCount',
  reaction: { _: 'reactionEmoji', emoticon },
  count: n,
  ...(chosenOrder === undefined ? {} : { chosenOrder }),
});

const reactor = (userId: number, emoticon: string, my = false) => ({
  _: 'messagePeerReaction',
  peerId: { _: 'peerUser', userId },
  date: 0,
  my,
  reaction: { _: 'reactionEmoji', emoticon },
});

function captureEmits(): { events: Record<string, unknown>[]; restore: () => void } {
  const events: Record<string, unknown>[] = [];
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array): boolean => {
    for (const line of String(chunk).split('\n').filter(Boolean))
      events.push(JSON.parse(line) as Record<string, unknown>);
    return true;
  }) as typeof process.stdout.write;
  return { events, restore: () => void (process.stdout.write = orig) };
}

describe('inbound reactions', () => {
  let emitter: FakeEmitter;

  beforeEach(() => {
    emitter = fakeEmitter();
  });
  afterEach(() => {});

  test('emits an add reactionEnvelope for a new reaction from another user', () => {
    subscribeReactions(fakeClient(emitter));
    const cap = captureEmits();
    emitter.fire(reactionUpdate([reactor(222, '👍')]));
    cap.restore();
    expect(cap.events).toHaveLength(1);
    expect(cap.events[0]).toMatchObject({
      station: 'telegram',
      line: 'metro://telegram/default/111',
      from: 'metro://telegram/default/user/222',
      message_id: '42',
      event: { type: 'react', emoji: '👍', targetId: '42' },
      payload: { removed: false },
    });
  });

  test('emits a removed reactionEnvelope when a reaction disappears', () => {
    subscribeReactions(fakeClient(emitter));
    const cap = captureEmits();
    emitter.fire(reactionUpdate([reactor(222, '👍')], 43));
    emitter.fire(reactionUpdate([], 43));
    cap.restore();
    expect(cap.events).toHaveLength(2);
    expect(cap.events[1]).toMatchObject({
      from: 'metro://telegram/default/user/222',
      message_id: '43',
      payload: { removed: true },
    });
  });

  test('a reaction in a private chat with a bot is not told, one with a person is', () => {
    subscribeReactions(fakeClient(emitter));
    const known = (bot: boolean): PeersIndex =>
      PeersIndex.from({ users: [{ _: 'user', id: 111, bot } as tl.RawUser] });
    const cap = captureEmits();
    emitter.fire({ ...(reactionUpdate([reactor(111, '👍')], 60) as object), peers: known(true) });
    emitter.fire({ ...(aggregateUpdate([count('👍', 1)], 61) as object), peers: known(true) });
    const fromBot = cap.events.length;
    emitter.fire({ ...(reactionUpdate([reactor(111, '👍')], 62) as object), peers: known(false) });
    cap.restore();
    expect(fromBot).toBe(0);
    expect(cap.events.map((event) => event.message_id)).toEqual(['62']);
  });

  test('filters out the session account own reaction (my flag)', () => {
    subscribeReactions(fakeClient(emitter));
    const cap = captureEmits();
    emitter.fire(reactionUpdate([reactor(999, '❤️', true)], 44));
    cap.restore();
    expect(cap.events).toHaveLength(0);
  });

  test('emits a DM add via aggregate results when recentReactions is empty', () => {
    subscribeReactions(fakeClient(emitter));
    const cap = captureEmits();
    emitter.fire(aggregateUpdate([count('👍', 1)], 50));
    cap.restore();
    expect(cap.events).toHaveLength(1);
    expect(cap.events[0]).toMatchObject({
      line: 'metro://telegram/default/111',
      from: 'metro://telegram/default/user/111',
      message_id: '50',
      event: { type: 'react', emoji: '👍', targetId: '50' },
      payload: { removed: false },
    });
  });

  test('emits a DM removed via aggregate results when the count falls', () => {
    subscribeReactions(fakeClient(emitter));
    const cap = captureEmits();
    emitter.fire(aggregateUpdate([count('👍', 2)], 51));
    emitter.fire(aggregateUpdate([count('👍', 1)], 51));
    cap.restore();
    expect(cap.events).toHaveLength(2);
    expect(cap.events[1]).toMatchObject({
      from: 'metro://telegram/default/user/111',
      message_id: '51',
      payload: { removed: true },
    });
  });

  test('excludes the session own aggregate reaction via chosenOrder', () => {
    subscribeReactions(fakeClient(emitter));
    const cap = captureEmits();
    emitter.fire(aggregateUpdate([count('❤️', 1, 1)], 52));
    cap.restore();
    expect(cap.events).toHaveLength(0);
  });

  test('counts the peer reaction even when the session also reacted', () => {
    subscribeReactions(fakeClient(emitter));
    const cap = captureEmits();
    emitter.fire(aggregateUpdate([count('👍', 2, 1)], 53));
    cap.restore();
    expect(cap.events).toHaveLength(1);
    expect(cap.events[0]).toMatchObject({
      from: 'metro://telegram/default/user/111',
      message_id: '53',
      payload: { removed: false },
    });
  });
});
