import { afterEach, describe, expect, test } from 'bun:test';
import { closeEphemeralKeepalive, ephemeralHistoryFrom } from '../src/api/chat-ephemeral.js';
import { toChatMessage } from '../src/api/chats.js';

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

const said = (seq: number, text: string): NonNullable<ReturnType<typeof toChatMessage>> => {
  const message = toChatMessage({ id: `msg${String(seq).padStart(8, '0')}`, seq, role: 'user', text });
  if (message === null) throw new Error('not a message');
  return message;
};

describe('a private chat kept by the page', () => {
  test('closes with a request a browser still sends while the page goes away: kept alive, and no header that asks permission first', () => {
    const sent: { url: string; init: RequestInit }[] = [];
    globalThis.fetch = ((url: string, init: RequestInit) => {
      sent.push({ url, init });
      return Promise.reject(new Error('offline'));
    }) as unknown as typeof fetch;
    closeEphemeralKeepalive('box.agents.metro.box', 'chatPriv001', 'ticket.one');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toEndWith('/api/chat/ephemeral/chatPriv001/close');
    expect(sent[0]?.init).toEqual({ method: 'POST', keepalive: true, body: '{"ticket":"ticket.one"}' });
  });

  test('sends what was said again, dropping the oldest messages when there is too much', () => {
    const short = ephemeralHistoryFrom([said(1, 'one'), said(2, 'two')], []);
    expect(short.map((item) => item.text)).toEqual(['one', 'two']);
    const long = ephemeralHistoryFrom([said(1, 'é'.repeat(60_000)), said(2, 'b'.repeat(90_000)), said(3, 'last')], []);
    expect(long.map((item) => item.text.at(0))).toEqual(['b', 'l']);
  });
});
