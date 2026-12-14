import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.js';
import { setCurrentServer } from '../src/auth/daemon.js';
import { configurePlatform, memoryKeyValue } from '../src/platform.js';
import type { Payload } from '../src/export/pack.js';
import { applyPayload, gatherPayload } from '../src/export/transfer.js';
import { installTestAccount } from './account-fixture.js';

const API = 'https://api.metro.box/api';
const BOX = 'https://metro-emma.ts.net/api/claude';
const AGENT = 'emma0000001';
const OLD = '11111111-2222-4333-8444-555555555555';
const NEW = '66666666-7777-4888-9999-000000000000';
const realFetch = globalThis.fetch;
const sessions = new Set(['sessions'] as const);
const local = { id: 'local', name: 'Emma' };
const home = { agent: AGENT, admin: true };

let calls: string[] = [];

function route(replies: Record<string, Response>): void {
  calls = [];
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`;
    calls.push(key);
    return Promise.resolve(replies[key]?.clone() ?? Response.json({ error: `no route ${key}` }, { status: 500 }));
  }) as unknown as typeof fetch;
}

const listed = (ids: string[]): Response => Response.json({ saving: true, sessions: ids.map((id) => ({ id, title: 'Hello', lastAt: null, bytes: 10 })) });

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

  test('an import in append mode writes through the box only what Metro does not hold yet', async () => {
    installTestAccount();
    setCurrentServer({ id: AGENT, host: 'metro-emma.ts.net' });
    route({
      [`GET ${API}/agents/${AGENT}/sessions`]: listed([OLD]),
      [`GET ${BOX}/projects`]: Response.json({ projects: [{ id: '-home-agent', sessions: 1 }] }),
      [`PUT ${BOX}/sessions/${NEW}?project=-home-agent`]: Response.json({ ok: true }),
    });
    const payload: Payload = { version: 1, exportedAt: 'now', agent: local, sessions: [{ project: '-home-agent', id: OLD, text: 'a\n' }, { project: '-home-agent', id: NEW, text: 'b\n' }] };
    const applied = await applyPayload(payload, sessions, 'append', local, home);
    expect(applied).toMatchObject({ sessions: 1, skipped: 1 });
    expect(calls.filter((call) => call.startsWith('PUT'))).toEqual([`PUT ${BOX}/sessions/${NEW}?project=-home-agent`]);
  });
});
