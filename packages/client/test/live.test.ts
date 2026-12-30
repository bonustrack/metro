import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.ts';
import { followLive, type LiveNotice } from '../src/api/live.ts';
import { installTestAccount } from './account-fixture.js';

const encoder = new TextEncoder();

describe('the live stream of api.metro.box', () => {
  const realFetch = globalThis.fetch;
  const asked: { url: string; method: string; headers: Record<string, string> }[] = [];

  beforeEach(() => {
    clearAccount();
    installTestAccount();
    asked.length = 0;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    clearAccount();
  });

  test('it is a GET with the bearer in a header, never in the address, and each notice reaches the page in order', async () => {
    globalThis.fetch = ((url: string, init?: RequestInit) => {
      asked.push({ url, method: String(init?.method), headers: { ...(init?.headers as Record<string, string>) } });
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of [': open\n\n', 'data: {"t":"chat","chat":"chat0000001"}\n\n', ': beat\n\ndata: {"t":"approvals","agent":"agent000001"}\n\ndata: {"t":"nope"}\n\n', 'data: {"t":"chats"}\n\n', 'data: {"t":"chats","tags":true}\n\n', 'data: {"t":"chats","tags":"yes"}\n\n']) controller.enqueue(encoder.encode(chunk));
          controller.close();
        },
      });
      return Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } }));
    }) as unknown as typeof fetch;
    const notices: LiveNotice[] = [];
    let opened = 0;
    await followLive(new AbortController().signal, { onOpen: () => { opened += 1; }, onNotice: (notice) => { notices.push(notice); } });
    expect(opened).toBe(1);
    expect(notices).toEqual([{ t: 'chat', chat: 'chat0000001' }, { t: 'approvals', agent: 'agent000001' }, { t: 'chats' }, { t: 'chats', tags: true }, { t: 'chats' }]);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.method).toBe('GET');
    expect(asked[0]?.url.endsWith('/api/live')).toBe(true);
    expect(asked[0]?.headers.authorization?.startsWith('Bearer ')).toBe(true);
    expect(asked[0]?.headers.accept).toBe('text/event-stream');
  });
});
