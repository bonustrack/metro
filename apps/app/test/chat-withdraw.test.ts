import { beforeEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { ForbiddenError, HttpError, NotFoundError } from '@metro-labs/client/api/client';
import type { ChatMessage, ChatPage } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { signedIn } from '../../../packages/client/test/fetch-fixture.ts';
import { holdersOf, type StoredTalk } from '../src/lib/chat-channel-view.ts';
import { inOrder } from '../src/lib/chat-handover.ts';
import { outgoingMessage, unsentIds } from '../src/lib/chat-outbox.ts';
import { hasSend, leaveForWatch, leftForWatch, rememberSend, takeSend } from '../src/lib/chat-sends.ts';
import type { LiveTurn } from '../src/lib/chat-turn.ts';
import { canWithdraw, withdrawables, withdrawMessage, type WithdrawApi } from '../src/lib/chat-withdraw.ts';
import { orgKey, sharedChatKey } from '../src/lib/queries.ts';

signedIn();

const CHAT = 'chatBack001';
const live = (extra: Partial<LiveTurn> = {}): LiveTurn => ({ phase: 'live', parts: [], state: null, error: null, delivery: 'pending', again: 'send', answers: ['a'], ...extra });
const status = (extra: Partial<ServerStatus> = {}): ServerStatus => ({ state: 'live', version: '0.1.0-beta.450', owner: null, ...extra });
const said = (id: string, seq = 3, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, seq, role: 'user', author: 'ann', replyTo: null, answeredBy: null, at: 1, text: id, files: [], reply: null, ...extra });
const talk = (agent: string, waiting: string[], host: string | null = `${agent}.host`): StoredTalk => ({ agent, ticket: `${agent}-ticket`, talk: { host, waiting } }) as unknown as StoredTalk;

describe('which waiting messages can be taken back', () => {
  test('on a live box on beta.450 or later, an unknown version too, for a person who may write', () => {
    expect(withdrawables(['b', 'c'], live(), true, status())).toEqual(['b', 'c']);
    expect(withdrawables(['b'], live(), true, status({ version: null }))).toEqual(['b']);
    expect(withdrawables(['b'], live(), true, status({ version: '0.1.0-beta.449' }))).toEqual([]);
    expect(withdrawables(['b'], live(), true, status({ state: 'offline' }))).toEqual([]);
    expect(withdrawables(['b'], live(), true, undefined)).toEqual([]);
    expect(withdrawables(['b'], live(), false, status())).toEqual([]);
  });

  test('never one the reply already answers, and none before the reply is known', () => {
    expect(withdrawables(['b', 'c'], live({ answers: ['a', 'b'] }), true, status())).toEqual(['c']);
    expect(withdrawables(['b'], live({ phase: 'idle' }), true, status())).toEqual([]);
  });

  test('a message whose own send did not answer yet is known, so it shows no buttons', () => {
    const shown = outgoingMessage('ann', 'hi', [], 5);
    const page = [said('real', 2, { text: 'hi', at: 6 })];
    expect(unsentIds(page, [{ message: shown, sent: null }])).toEqual(['real']);
    expect(unsentIds(page, [{ message: shown, sent: 'real' }])).toEqual([]);
    expect(unsentIds([], [{ message: shown, sent: null }])).toEqual([]);
  });

  test('only by its author, never the first message, a hook’s message or a reply', () => {
    const held = [{ host: 'box', ticket: 't' }];
    expect(canWithdraw(said('b'), 'ann', held)).toBe(true);
    expect(canWithdraw(said('b'), 'bob', held)).toBe(false);
    expect(canWithdraw(said('b'), null, held)).toBe(false);
    expect(canWithdraw(said('b', 1), 'ann', held)).toBe(false);
    expect(canWithdraw(said('b', 3, { via: 'hook' } as Partial<ChatMessage>), 'ann', held)).toBe(false);
    expect(canWithdraw(said('b', 3, { role: 'assistant' }), 'ann', held)).toBe(false);
    expect(canWithdraw(said('b'), 'ann', [])).toBe(false);
  });

  test('with several agents, only while every agent it asks still has it waiting', () => {
    const both = said('b', 3, { asked: { nova: null, rex: null } });
    expect(holdersOf(both, 'nova', [talk('nova', ['b']), talk('rex', ['b'])])).toEqual([
      { agent: 'nova', host: 'nova.host', ticket: 'nova-ticket' },
      { agent: 'rex', host: 'rex.host', ticket: 'rex-ticket' },
    ]);
    expect(holdersOf(both, 'nova', [talk('nova', ['b']), talk('rex', [])])).toEqual([]);
    expect(holdersOf(both, 'nova', [talk('nova', ['b'])])).toEqual([]);
    expect(holdersOf(both, 'nova', [talk('nova', ['b']), talk('rex', ['b'], null)])).toEqual([]);
    expect(holdersOf(said('b', 3, { asked: {} }), 'nova', [talk('nova', ['b'])])).toEqual([]);
  });
});

describe('taking a message back', () => {
  let client = new QueryClient();
  const order: string[] = [];
  const api = (extra: Partial<WithdrawApi> = {}): WithdrawApi => ({
    withdraw: (host, message, ticket) => { order.push(`box ${host} ${message} ${ticket}`); return Promise.resolve(true); },
    renew: (_chat, agent) => Promise.resolve(`fresh ${agent ?? 'own'}`),
    remove: (chat, message) => { order.push(`api ${chat} ${message}`); return Promise.resolve(); },
    ...extra,
  });
  const ask = { chat: CHAT, message: 'b', holders: [{ host: 'box', ticket: 'old' }] };
  const memberKey = (): string[] => orgKey('chat', CHAT);
  const guestKey = sharedChatKey(CHAT, 'guest_1');
  const show = (key: string[], ...ids: string[]): void => { client.setQueryData(key, { messages: ids.map((id) => said(id)), rev: 'r' } as unknown as ChatPage); };
  const shown = (key: string[]): string[] | undefined => client.getQueryData<ChatPage>(key)?.messages.map((one) => one.id);

  beforeEach(() => {
    client = new QueryClient();
    order.length = 0;
    takeSend('b');
    show(memberKey(), 'a', 'b', 'c');
  });

  test('asks the box first, then removes it from the chat, and the page drops it without a new read', async () => {
    await withdrawMessage(client, ask, api());
    expect(order).toEqual(['box box b old', `api ${CHAT} b`]);
    expect(shown(memberKey())).toEqual(['a', 'c']);
    expect(client.getQueryData<ChatPage>(memberKey())?.rev).toBeNull();
  });

  test('a guest’s page drops it too, and a member’s marker on the shared link stays', async () => {
    client = new QueryClient();
    show(guestKey, 'a', 'b');
    client.setQueryData(sharedChatKey(CHAT, 'user_1'), 'member');
    await withdrawMessage(client, ask, api());
    expect([shown(guestKey), client.getQueryData<string>(sharedChatKey(CHAT, 'user_1'))]).toEqual([['a'], 'member']);
  });

  test('asks every agent, each with its own ticket, and takes a fresh one once when the box refuses it', async () => {
    const holders = [{ agent: 'nova', host: 'nova.host', ticket: 'n' }, { agent: 'rex', host: 'rex.host', ticket: 'r' }];
    const withdraw: WithdrawApi['withdraw'] = (host, _message, ticket) => { order.push(`${host} ${ticket}`); return ticket === 'r' ? Promise.reject(new ForbiddenError('old ticket')) : Promise.resolve(true); };
    await withdrawMessage(client, { ...ask, holders }, api({ withdraw }));
    expect(order).toEqual(['nova.host n', 'rex.host r', 'rex.host fresh rex', `api ${CHAT} b`]);
  });

  test('a message the agent started on stays, in the chat and on the page, and the person is told', async () => {
    await expect(withdrawMessage(client, ask, api({ withdraw: () => Promise.resolve(false) }))).rejects.toThrow('The agent already started on this message.');
    expect([order, shown(memberKey())]).toEqual([[], ['a', 'b', 'c']]);
  });

  test('a box that does not hold it lets metro.box decide, and any other failure removes nothing', async () => {
    await withdrawMessage(client, ask, api({ withdraw: () => Promise.reject(new NotFoundError('no reply here')) }));
    expect(order).toEqual([`api ${CHAT} b`]);
    show(memberKey(), 'a', 'b');
    await expect(withdrawMessage(client, ask, api({ withdraw: () => Promise.reject(new HttpError('down', 503)) }))).rejects.toThrow('down');
    expect([order, shown(memberKey())]).toEqual([[`api ${CHAT} b`], ['a', 'b']]);
  });

  test('metro.box keeps an answered message, so the page keeps it and says why', async () => {
    await expect(withdrawMessage(client, ask, api({ remove: () => Promise.reject(new HttpError('The agent already started.', 409)) }))).rejects.toThrow('The agent already started.');
    expect(shown(memberKey())).toEqual(['a', 'b', 'c']);
  });

  test('a removal whose answer was lost, or that another tab did first, still counts once the chat no longer has it', async () => {
    for (const err of [new TypeError('Failed to fetch'), new NotFoundError('no such message')]) {
      const remove = (): Promise<never> => { show(memberKey(), 'a', 'c'); return Promise.reject(err); };
      await withdrawMessage(client, ask, api({ remove }));
      expect(shown(memberKey())).toEqual(['a', 'c']);
    }
    client = new QueryClient();
    await expect(withdrawMessage(client, ask, api({ remove: () => Promise.reject(new TypeError('Failed to fetch')) }))).rejects.toThrow('Failed to fetch');
  });

  test('waits for the hand-over in progress, and a message not handed over yet is never handed over after', async () => {
    let handed: () => void = () => undefined;
    const before = inOrder(CHAT, () => new Promise<void>((resolve) => { handed = resolve; }));
    rememberSend('b', 'send', 'b');
    const back = withdrawMessage(client, ask, api());
    await Promise.resolve();
    expect(order).toEqual([]);
    handed();
    await Promise.all([before, back]);
    expect([order.length, hasSend('b')]).toEqual([2, false]);
  });

  test('a send that failed once may be on the box, so the box is asked, and a failure puts the send back as it was', async () => {
    leaveForWatch(CHAT, 'b', { ticket: 'send', text: 'b', files: [] });
    await expect(withdrawMessage(client, ask, api({ remove: () => Promise.reject(new HttpError('down', 503)) }))).rejects.toThrow('down');
    expect(order).toEqual(['box box b old']);
    expect(leftForWatch('b')).toBe(true);
    expect(takeSend('b')).toMatchObject({ ticket: 'send', text: 'b', tried: true });
  });
});
