import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { startInbound } from '../src/inbound.ts';
import type { UserClient } from '../src/client.ts';

type Listener = (value: unknown) => void;

const person = { type: 'user', id: 111, isSelf: false, isBot: false, username: 'alice', firstName: 'Alice' };
const bot = { type: 'user', id: 222, isSelf: false, isBot: true, username: 'emmabot', firstName: 'Emma' };
const group = { type: 'chat', id: -1009, title: 'Team' };

const message = (sender: unknown, chat: unknown, over: Record<string, unknown> = {}): unknown => ({
  id: 42,
  isOutgoing: false,
  date: new Date('2026-12-30T00:00:00.000Z'),
  text: 'pong 1',
  isTopicMessage: false,
  replyToMessage: null,
  media: null,
  sender,
  chat,
  ...over,
});

describe('inbound messages', () => {
  const listeners = { message: [] as Listener[], edit: [] as Listener[] };
  const write = process.stdout.write.bind(process.stdout);
  let events: Record<string, unknown>[] = [];

  beforeEach(async () => {
    events = [];
    listeners.message = [];
    listeners.edit = [];
    process.stdout.write = ((chunk: string | Uint8Array): boolean => {
      for (const line of String(chunk).split('\n').filter(Boolean)) events.push(JSON.parse(line) as Record<string, unknown>);
      return true;
    }) as typeof process.stdout.write;
    await startInbound({
      account: { id: 'default', session: 's' },
      connect: () => Promise.resolve(),
      startUpdates: () => Promise.resolve(),
      tg: {
        onNewMessage: { add: (listener: Listener) => listeners.message.push(listener) },
        onEditMessage: { add: (listener: Listener) => listeners.edit.push(listener) },
        onRawUpdate: { add: () => undefined },
      },
    } as unknown as UserClient);
  });

  afterEach(() => {
    process.stdout.write = write;
  });

  const fire = (to: Listener[], value: unknown): void => {
    for (const listener of to) listener(value);
  };

  test('a private message from a person is told', () => {
    fire(listeners.message, message(person, person));
    expect(events.map((event) => event.from)).toEqual(['metro://telegram/default/user/111']);
  });

  test('a private message from a bot is not told, nor its edit, nor its file', () => {
    fire(listeners.message, message(bot, bot));
    fire(listeners.edit, message(bot, bot, { text: 'pong 2' }));
    fire(listeners.message, message(bot, bot, { media: { type: 'document' } }));
    expect(events).toEqual([]);
  });

  test('a bot writing in a group is told', () => {
    fire(listeners.message, message(bot, group));
    expect(events.map((event) => event.line)).toEqual(['metro://telegram/default/-1009']);
  });

  test('a message this account sends to a bot is not told', () => {
    fire(listeners.message, message({ ...person, isSelf: true }, bot, { isOutgoing: true }));
    expect(events).toEqual([]);
  });
});
