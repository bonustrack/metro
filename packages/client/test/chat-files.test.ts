import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.ts';
import { NotFoundError } from '../src/api/client.js';
import { chatFileRequest, fetchChatFile, uploadChatFile } from '../src/api/chat-files.js';
import { fetchChat, postChatMessage, startChat, toChatMessage } from '../src/api/chats.js';
import { installTestAccount } from './account-fixture.js';

const realFetch = globalThis.fetch;

interface Seen {
  url: string;
  method: string;
  ticket: string | null;
  authorization: string | null;
  body: unknown;
}

let seen: Seen[] = [];

function serve(answer: () => Response): void {
  seen = [];
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    seen.push({ url, method: init?.method ?? 'GET', ticket: headers.get('x-metro-chat-ticket'), authorization: headers.get('authorization'), body: init?.body ?? null });
    return Promise.resolve(answer());
  }) as unknown as typeof fetch;
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const MESSAGE = { id: 'msg00000001', seq: 1, role: 'user', text: '', files: [{ id: 'fileAAAAAAA', name: 'plan.pdf', type: 'application/pdf', size: 3 }] };

beforeEach(() => {
  clearAccount();
  installTestAccount();
});
afterEach(() => {
  globalThis.fetch = realFetch;
  clearAccount();
});

describe('reading a chat again', () => {
  const REV = 'r'.repeat(43);
  const page = { chat: { id: 'chat0000001', title: 'Plan' }, messages: [MESSAGE], people: [{ id: 'user_1', name: 'Ana' }], ticket: 'view.one', rev: REV };

  test('names the revision it holds, and keeps its own messages when the answer is that nothing changed', async () => {
    serve(() => json(page));
    const first = await fetchChat('chat0000001');
    expect(first.rev).toBe(REV);
    expect(seen[0]?.url.endsWith('/api/chats/chat0000001?events=1&partial=1')).toBe(true);
    serve(() => json({ same: true, rev: REV, ticket: 'view.two' }));
    const again = await fetchChat('chat0000001', false, first);
    expect(seen[0]?.url.endsWith(`/api/chats/chat0000001?events=1&seen=0&known=${REV}&partial=1`)).toBe(true);
    expect(again.messages).toBe(first.messages);
    expect(again.people).toBe(first.people);
    expect(again.chat).toBe(first.chat);
    expect(again.ticket).toBe('view.two');
  });

  test('an older api that sends no revision, or a page changed here, asks for the whole chat', async () => {
    serve(() => json({ ...page, rev: undefined }));
    const old = await fetchChat('chat0000001');
    expect(old.rev).toBeNull();
    await fetchChat('chat0000001', true, old);
    expect(seen[1]?.url.includes('known')).toBe(false);
    serve(() => json({ same: true, rev: REV, ticket: 'view.two' }));
    await expect(fetchChat('chat0000001')).rejects.toThrow();
  });

  test('each model it used names the account it went through, and an older api that names none reads as no account', async () => {
    const used = { worker: null, parent: null, provider: 'codex', model: 'gpt-6.3-astra', calls: 2, tokens: 40, micros: 0 };
    serve(() => json({ ...page, models: [{ ...used, connection: 'conn0000001' }, used, { ...used, connection: '' }, { ...used, connection: 7 }] }));
    expect((await fetchChat('chat0000001')).models.map((one) => one.connection)).toEqual(['conn0000001', null, null, null]);
  });
});

describe('a file request handed to the phone', () => {
  test('carries the box address, the sign-in and the view ticket in headers, never in the url', async () => {
    const request = await chatFileRequest('emma.ts.net', 'chat0000001', 'fileAAAAAAA', 'view.ticket.sig');
    expect(request.url).toBe('https://emma.ts.net/api/chat/files/chat0000001/fileAAAAAAA');
    expect(request.headers['x-metro-chat-ticket']).toBe('view.ticket.sig');
    expect(request.headers.authorization?.startsWith('Bearer ')).toBe(true);
  });
});

describe('the bytes of a chat file go to the box, never through a url', () => {
  test('an upload is a PUT of the bytes with the send ticket in a header', async () => {
    serve(() => json({ ok: true }));
    const bytes = new Blob(['abc']);
    await uploadChatFile('emma.ts.net', 'msg00000001', 'fileAAAAAAA', 'send.ticket.sig', bytes);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: 'https://emma.ts.net/api/chat/files/msg00000001/fileAAAAAAA', method: 'PUT', ticket: 'send.ticket.sig', body: bytes });
    expect(seen[0]?.authorization?.startsWith('Bearer ')).toBe(true);
    expect(seen[0]?.url.includes('ticket')).toBe(false);
  });

  test('a file is read with the view ticket in a header, and a file the box no longer has is a 404', async () => {
    serve(() => new Response('png-bytes', { status: 200, headers: { 'content-type': 'image/png' } }));
    const blob = await fetchChatFile('emma.ts.net', 'chat0000001', 'fileAAAAAAA', 'view.ticket.sig');
    expect(await blob.text()).toBe('png-bytes');
    expect(seen[0]).toMatchObject({ url: 'https://emma.ts.net/api/chat/files/chat0000001/fileAAAAAAA', method: 'GET', ticket: 'view.ticket.sig' });
    serve(() => json({ error: 'not found' }, 404));
    await expect(fetchChatFile('emma.ts.net', 'chat0000001', 'fileAAAAAAA', 'view.ticket.sig')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('chat files are read two at a time', () => {
  test('a third download waits for a free place, and one the person asked for goes before those already waiting', async () => {
    const started: string[] = [];
    const release = new Map<string, () => void>();
    globalThis.fetch = ((url: string) => {
      const name = url.split('/').at(-1) ?? '';
      started.push(name);
      return new Promise<Response>((resolve) => {
        release.set(name, () => { resolve(new Response(name, { status: 200 })); });
      });
    }) as unknown as typeof fetch;
    const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 5); });
    const read = (file: string, first = false): Promise<Blob> => fetchChatFile('emma.ts.net', 'chat0000001', file, 'view.ticket.sig', { first });
    const all = [read('fileAAAAAAA'), read('fileBBBBBBB'), read('fileCCCCCCC'), read('fileDDDDDDD'), read('fileEEEEEEE', true)];
    await settle();
    expect(started).toEqual(['fileAAAAAAA', 'fileBBBBBBB']);
    release.get('fileAAAAAAA')?.();
    await settle();
    expect(started).toEqual(['fileAAAAAAA', 'fileBBBBBBB', 'fileEEEEEEE']);
    release.get('fileBBBBBBB')?.();
    release.get('fileEEEEEEE')?.();
    await settle();
    expect(started).toEqual(['fileAAAAAAA', 'fileBBBBBBB', 'fileEEEEEEE', 'fileCCCCCCC', 'fileDDDDDDD']);
    release.get('fileCCCCCCC')?.();
    release.get('fileDDDDDDD')?.();
    expect(await Promise.all(all.map(async (blob) => (await blob).text()))).toEqual(['fileAAAAAAA', 'fileBBBBBBB', 'fileCCCCCCC', 'fileDDDDDDD', 'fileEEEEEEE']);
  });

  test('small copies have four places of their own and ask for the small size, so full files never hold them back', async () => {
    const started: string[] = [];
    const release: (() => void)[] = [];
    globalThis.fetch = ((url: string) => {
      started.push(url.split('/').at(-1) ?? '');
      return new Promise<Response>((resolve) => { release.push(() => { resolve(new Response('x', { status: 200 })); }); });
    }) as unknown as typeof fetch;
    const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 5); });
    const read = (file: string, size: 'original' | 'preview'): Promise<Blob> => fetchChatFile('emma.ts.net', 'chat0000001', file, 'view.t', { size });
    const all = [read('fileAAAAAAA', 'original'), read('fileBBBBBBB', 'original'), read('fileCCCCCCC', 'original'), ...['1', '2', '3', '4', '5'].map((n) => read(`image00000${n}`, 'preview'))];
    await settle();
    expect(started).toEqual(['fileAAAAAAA', 'fileBBBBBBB', ...['1', '2', '3', '4'].map((n) => `image00000${n}?size=preview`)]);
    while (release.length > 0) {
      release.shift()?.();
      await settle();
    }
    expect(await Promise.all(all)).toHaveLength(8);
  });

  test('a download that fails gives its place to the next one', async () => {
    serve(() => json({ error: 'not found' }, 404));
    const results = await Promise.allSettled(['fileAAAAAAA', 'fileBBBBBBB', 'fileCCCCCCC'].map((file) => fetchChatFile('emma.ts.net', 'chat0000001', file, 'view.ticket.sig')));
    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected', 'rejected']);
    serve(() => new Response('ok', { status: 200 }));
    expect(await (await fetchChatFile('emma.ts.net', 'chat0000001', 'fileAAAAAAA', 'view.ticket.sig')).text()).toBe('ok');
    expect(seen).toHaveLength(1);
  });
});

describe('a download nobody wants any more', () => {
  test('is cancelled with the signal the page gives, mid-way or before it starts, and frees its place', async () => {
    let signals: (AbortSignal | null)[] = [];
    globalThis.fetch = ((_url: string, init?: RequestInit) => {
      signals.push(init?.signal ?? null);
      return new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => { reject(init.signal?.reason as Error); });
        if (init?.signal === undefined || init.signal === null) resolve(new Response('x'));
      });
    }) as unknown as typeof fetch;
    const leaving = new AbortController();
    const running = fetchChatFile('metro-x.ts.net', 'chat0000001', 'fileAAAAAAA', 'view.t', { signal: leaving.signal });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(signals).toHaveLength(1);
    leaving.abort();
    expect(await running.then(() => 'done', () => 'cancelled')).toBe('cancelled');
    signals = [];
    const gone = new AbortController();
    gone.abort();
    expect(await fetchChatFile('metro-x.ts.net', 'chat0000001', 'fileAAAAAAA', 'view.t', { signal: gone.signal }).then(() => 'done', () => 'cancelled')).toBe('cancelled');
    expect(signals).toHaveLength(0);
    serve(() => new Response('ok'));
    expect(await (await fetchChatFile('metro-x.ts.net', 'chat0000001', 'fileAAAAAAA', 'view.t')).text()).toBe('ok');
  });
});

describe('a download on the phone', () => {
  const phoneSignal = (): AbortController => {
    const controller = new AbortController();
    Object.defineProperty(controller.signal, 'throwIfAborted', { value: undefined });
    return controller;
  };

  test('works with a signal that has no throwIfAborted, and is still cancelled by it', async () => {
    serve(() => new Response('ok'));
    const wanted = phoneSignal();
    expect(wanted.signal.throwIfAborted).toBeUndefined();
    expect(await (await fetchChatFile('metro-x.ts.net', 'chat0000001', 'fileAAAAAAA', 'view.t', { signal: wanted.signal })).text()).toBe('ok');
    const gone = phoneSignal();
    gone.abort();
    const failure = await fetchChatFile('metro-x.ts.net', 'chat0000001', 'fileAAAAAAA', 'view.t', { signal: gone.signal }).then(() => null, (err: unknown) => err);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).name).toBe('AbortError');
    expect(seen).toHaveLength(1);
  });
});

describe('a message names its files to metro.box', () => {
  test('only the name, type and size of each file are posted, and nothing when there is none', async () => {
    serve(() => json({ chat: { id: 'chat0000001' }, message: MESSAGE, ticket: 't' }));
    const loose = { name: 'plan.pdf', type: 'application/pdf', size: 3, preview: 'blob:x', key: 'pick-1' };
    const started = await startChat({ agent: 'agentEmma01', text: '', files: [loose] });
    expect(JSON.parse(String(seen[0]?.body))).toEqual({ agent: 'agentEmma01', text: '', files: [{ name: 'plan.pdf', type: 'application/pdf', size: 3 }] });
    expect(started.message.files).toEqual(MESSAGE.files);
    await startChat({ agent: 'agentEmma01', text: 'hi', project: 'Website' });
    expect(JSON.parse(String(seen.at(-1)?.body))).toEqual({ agent: 'agentEmma01', text: 'hi', project: 'Website' });
    await startChat({ agent: 'agentEmma01', text: 'hi', project: null });
    expect(JSON.parse(String(seen.at(-1)?.body))).toEqual({ agent: 'agentEmma01', text: 'hi' });
    await postChatMessage('chat0000001', 'hi');
    expect(JSON.parse(String(seen.at(-1)?.body))).toEqual({ text: 'hi' });
    await postChatMessage('chat0000001', '', [loose]);
    expect(JSON.parse(String(seen.at(-1)?.body))).toEqual({ text: '', files: [{ name: 'plan.pdf', type: 'application/pdf', size: 3 }] });
  });

  test('a files-only message reads as empty text, not unreadable, and bad files are dropped', () => {
    const read = toChatMessage({ ...MESSAGE, files: [...MESSAGE.files, { id: '../etc', name: 'x', size: 1 }, { id: 'fileBBBBBBB', name: 'big', size: 99_999_999 }, 'nope'] });
    expect(read.text).toBe('');
    expect(read.files).toEqual(MESSAGE.files);
    expect(toChatMessage({ id: 'm', role: 'user', text: null }).text).toBeNull();
    expect(toChatMessage({ id: 'm', role: 'user', text: 'hi' }).files).toEqual([]);
    expect(toChatMessage({ id: 'r', role: 'assistant', files: MESSAGE.files, reply: { parts: [], state: 'done' } }).files).toEqual([]);
  });
});
