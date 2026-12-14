import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.js';
import { setCurrentServer } from '../src/auth/daemon.js';
import { configurePlatform, memoryKeyValue } from '../src/platform.js';
import type { Payload } from '../src/export/pack.js';
import { applyPayload, gatherPayload } from '../src/export/transfer.js';
import { installTestAccount } from './account-fixture.js';

const API = 'https://api.metro.box/api';
const AGENT = 'emma0000001';
const OLD = '11111111-2222-4333-8444-555555555555';
const NEW = '66666666-7777-4888-9999-000000000000';
const realFetch = globalThis.fetch;
const sessions = new Set(['sessions'] as const);
const local = { id: 'local', name: 'Emma' };
const home = { agent: AGENT, admin: true };

let calls: string[] = [];
let sent: { url: string; body: { chunks: { seq: number; data: string }[]; size?: number } }[] = [];

function route(replies: Record<string, Response>): void {
  calls = [];
  sent = [];
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`;
    calls.push(key);
    if (typeof init?.body === 'string') sent.push({ url, body: JSON.parse(init.body) as (typeof sent)[number]['body'] });
    return Promise.resolve(replies[key]?.clone() ?? Response.json({ error: `no route ${key}` }, { status: 500 }));
  }) as unknown as typeof fetch;
}

const listed = (ids: string[], bytes = 10): Response => Response.json({ saving: true, sessions: ids.map((id) => ({ id, title: 'Hello', lastAt: null, bytes })) });
const importUrl = (id: string): string => `POST ${API}/agents/${AGENT}/sessions/${id}/import`;
const CHUNK = 256 * 1024;

beforeAll(() => {
  configurePlatform({ kv: memoryKeyValue() });
});

afterEach(() => {
  globalThis.fetch = realFetch;
  setCurrentServer(null);
  clearAccount();
});

describe('sessions in a .metro file', () => {
  test('the export reads every session from Metro and never asks the box', async () => {
    installTestAccount();
    setCurrentServer({ id: AGENT, host: 'metro-emma.ts.net' });
    route({
      [`GET ${API}/agents/${AGENT}/sessions`]: listed([OLD]),
      [`GET ${API}/agents/${AGENT}/sessions/${OLD}/raw`]: new Response('{"type":"user"}\n'),
    });
    const gathered = await gatherPayload(local, sessions, 'now', home);
    expect(gathered.payload.sessions).toEqual([{ project: '-home-agent', id: OLD, text: '{"type":"user"}\n' }]);
    expect(calls.every((call) => call.includes(API))).toBe(true);
  });

  test('an import in append mode writes into Metro only what Metro does not hold yet, and never asks the box', async () => {
    installTestAccount();
    setCurrentServer({ id: AGENT, host: 'metro-emma.ts.net' });
    route({
      [`GET ${API}/agents/${AGENT}/sessions`]: listed([OLD]),
      [importUrl(NEW)]: Response.json({ session: NEW, size: 3 }),
    });
    const payload: Payload = { version: 1, exportedAt: 'now', agent: local, sessions: [{ project: '-home-agent', id: OLD, text: 'a\n' }, { project: '-home-agent', id: NEW, text: 'é\n' }] };
    const applied = await applyPayload(payload, sessions, 'append', local, home);
    expect(applied).toMatchObject({ sessions: 1, skipped: 1 });
    expect(calls.every((call) => call.includes(API))).toBe(true);
    expect(sent).toEqual([{ url: `${API}/agents/${AGENT}/sessions/${NEW}/import`, body: { chunks: [{ seq: 0, data: Buffer.from('é\n').toString('base64') }], size: 3 } }]);
  });

  test('a large session goes in pieces of whole chunks, and only the last one names the size', async () => {
    installTestAccount();
    route({ [importUrl(NEW)]: Response.json({ session: NEW }) });
    const text = `${JSON.stringify({ type: 'user', message: { content: 'x'.repeat(40 * CHUNK) } })}\n`;
    const payload: Payload = { version: 1, exportedAt: 'now', agent: local, sessions: [{ project: '-home-agent', id: NEW, text }] };
    expect(await applyPayload(payload, sessions, 'overwrite', local, home)).toMatchObject({ sessions: 1, skipped: 0 });
    expect(sent.map((one) => [one.body.chunks.length, one.body.size])).toEqual([[16, undefined], [16, undefined], [9, text.length]]);
    expect(sent.flatMap((one) => one.body.chunks.map((chunk) => chunk.seq))).toEqual(Array.from({ length: 41 }, (_, i) => i));
    const whole = Buffer.concat(sent.flatMap((one) => one.body.chunks.map((chunk) => Buffer.from(chunk.data, 'base64'))));
    expect(whole.toString('utf8')).toBe(text);
    expect(sent.slice(0, 2).every((one) => one.body.chunks.every((chunk) => Buffer.from(chunk.data, 'base64').length === CHUNK))).toBe(true);
  });

  test('a session Metro deleted, or one half imported before, is told apart: the first is left alone, the second sent again', async () => {
    installTestAccount();
    route({
      [`GET ${API}/agents/${AGENT}/sessions`]: listed([OLD], 0),
      [importUrl(OLD)]: Response.json({ session: OLD, size: 2 }),
      [importUrl(NEW)]: Response.json({ session: NEW, skipped: 'This session was deleted in Metro, so an import does not bring it back.' }),
    });
    const payload: Payload = { version: 1, exportedAt: 'now', agent: local, sessions: [{ project: '-home-agent', id: OLD, text: 'a\n' }, { project: '-home-agent', id: NEW, text: 'b\n' }, { project: '-home-agent', id: 'bad/id', text: 'c\n' }] };
    expect(await applyPayload(payload, sessions, 'append', local, home)).toMatchObject({ sessions: 1, skipped: 2 });
    expect(sent.map((one) => one.url.split('/').at(-2))).toEqual([OLD, NEW]);
  });
});
