import { beforeEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { signedIn } from '../../../packages/client/test/fetch-fixture.ts';
import { sendToChannel, stopChannel } from '../src/lib/chat-channel-send.ts';
import type { PickedFile } from '../src/lib/chat-files.ts';
import { uploadStateOf, uploadsOf } from '../src/lib/chat-uploads.ts';

signedIn();

const EMMA = 'agentEMMA01';
const NOVA = 'agentNOVA01';
const CHAT = { id: 'chatROOM001', agent: EMMA };
const FILE = { id: 'fileAAAA001', name: 'a.txt', type: 'text/plain', size: 5 };
const calls: string[] = [];
const bodies = new Map<string, unknown>();

const answer = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const picked = (): PickedFile => ({ key: 'a', name: FILE.name, type: FILE.type, size: FILE.size, preview: null, body: () => Promise.resolve(new Blob(['notes'])) });

function serve(message: string, sends: { agent: string; ticket: string }[], files: unknown[] = []): void {
  const row = { id: message, seq: 1, role: 'user', author: 'ann', replyTo: null, answeredBy: null, at: Date.now(), text: 'hi', files, model: null, reply: null };
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const call = `${init?.method ?? 'GET'} ${new URL(url).host}${new URL(url).pathname}`;
    if (init?.method !== 'GET') calls.push(call);
    if (typeof init?.body === 'string') bodies.set(call, JSON.parse(init.body));
    if (url.endsWith('/messages')) return Promise.resolve(answer({ message: row, ticket: 'upload-ticket', sends }));
    if (url.endsWith('/api/chat/turns')) return Promise.resolve(answer({ turn: message, queued: false }));
    if (init?.method === 'PUT' || url.endsWith('/stop')) return Promise.resolve(answer({}));
    return Promise.resolve(answer({}, 404));
  }) as unknown as typeof fetch;
}

const hostOf = (agent: string): string => (agent === EMMA ? 'emma.example' : 'nova.example');
const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 30); });

describe('a message written in a chat with several agents', () => {
  beforeEach(() => {
    calls.length = 0;
    bodies.clear();
  });

  test('goes to the box of each agent it asks, with that agent\'s ticket', async () => {
    serve('msgROOM0001', [{ agent: EMMA, ticket: 'for-emma' }, { agent: NOVA, ticket: 'for-nova' }]);
    await sendToChannel(new QueryClient(), CHAT, { text: 'hi', repliesTo: 'msgNOVA0001' }, hostOf);
    await settle();
    expect(bodies.get('POST api.metro.box/api/chats/chatROOM001/messages')).toEqual({ text: 'hi', repliesTo: 'msgNOVA0001' });
    expect(bodies.get('POST emma.example/api/chat/turns')).toEqual({ ticket: 'for-emma', text: 'hi' });
    expect(bodies.get('POST nova.example/api/chat/turns')).toEqual({ ticket: 'for-nova', text: 'hi' });
  });

  test('that asks nobody starts no reply from the page, and its files still reach a box', async () => {
    serve('msgROOM0002', [], [FILE]);
    await sendToChannel(new QueryClient(), CHAT, { text: 'hi', files: [picked()] }, hostOf);
    await settle();
    expect(calls).toEqual(['POST api.metro.box/api/chats/chatROOM001/messages', 'PUT emma.example/api/chat/files/msgROOM0002/fileAAAA001']);
    expect(uploadStateOf(uploadsOf('msgROOM0002'), FILE.id)).toBe('sent');
  });

  test('Stop all is one call to metro.box', async () => {
    serve('msgROOM0003', []);
    await stopChannel(new QueryClient(), CHAT.id);
    expect(calls).toEqual(['POST api.metro.box/api/chats/chatROOM001/stop']);
  });
});
