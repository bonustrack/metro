import { describe, expect, test } from 'bun:test';
import { newAgentKey } from '../src/connectors/agent-key.ts';
import type { MetroApi } from '../src/connectors/metro-api.ts';
import { chatSessionStore } from '../src/sessions/client.ts';

const KEY = newAgentKey();
const CHAT = 'chat0000001';
const S1 = 'a7fb5be2-f586-40cd-a384-7121b757f759';
const CODEX = 'codex:01a29a44-6efc-7881-a6c2-700433952a95';
const ASK = { chat: CHAT, before: 'msg00000009', from: 'msg00000004', patient: true };

interface FakeApi {
  api: MetroApi;
  bodies: unknown[];
}

function apiAnswering(statuses: number[], answer: Record<string, unknown> = { history: [], older: 0 }): FakeApi {
  const bodies: unknown[] = [];
  const api: MetroApi = {
    base: 'https://api.metro.test',
    now: () => Date.now(),
    fetch: (_url, init) => {
      bodies.push(JSON.parse(String(init.body)));
      const status = statuses.shift() ?? 200;
      return Promise.resolve(new Response(JSON.stringify(status === 200 ? answer : { error: 'api.metro.box is down' }), { status, headers: { 'content-type': 'application/json' } }));
    },
  };
  return { api, bodies };
}

function storeOf(fake: FakeApi, waits: number[] = []): ReturnType<typeof chatSessionStore> {
  return chatSessionStore(fake.api, () => KEY, (ms) => {
    waits.push(ms);
    return Promise.resolve();
  });
}

describe("a chat's earlier messages, read from Metro", () => {
  test('a read the next message needs tries again after 1, 2, 4 and 8 seconds while Metro is down, then answers', async () => {
    const fake = apiAnswering([502, 503, 502]);
    const waits: number[] = [];
    expect(await storeOf(fake, waits).history(ASK)).toEqual({ history: [], older: 0 });
    expect(waits).toEqual([1_000, 2_000, 4_000]);
    expect(fake.bodies).toHaveLength(4);
    expect(fake.bodies[0]).toEqual({ chat: CHAT, before: 'msg00000009', from: 'msg00000004' });
  });

  test('it gives up after five tries, and a refusal or a read kept only in case a resume fails is never tried again', async () => {
    const down = apiAnswering([502, 502, 502, 502, 502, 200]);
    const waits: number[] = [];
    await expect(storeOf(down, waits).history(ASK)).rejects.toMatchObject({ upstreamStatus: 502 });
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000]);
    expect(down.bodies).toHaveLength(5);
    const refused = apiAnswering([404]);
    await expect(storeOf(refused).history(ASK)).rejects.toMatchObject({ upstreamStatus: 404 });
    expect(refused.bodies).toHaveLength(1);
    const once = apiAnswering([502]);
    await expect(storeOf(once).history({ ...ASK, from: null, patient: false })).rejects.toMatchObject({ upstreamStatus: 502 });
    expect(once.bodies).toEqual([{ chat: CHAT, before: 'msg00000009' }]);
  });
});

describe("a chat's sessions, read from and kept in Metro", () => {
  test('a read gives the session of every runtime Metro holds, and drops one that is not of its runtime', async () => {
    const fake = apiAnswering([], { session: CODEX, sessions: { codex: { session: CODEX, from: null }, claude: { session: S1, from: 'msg00000049' }, agy: { session: S1, from: null } } });
    expect(await storeOf(fake).read(CHAT)).toEqual({ session: CODEX, sessions: { codex: { session: CODEX, from: null }, claude: { session: S1, from: 'msg00000049' } } });
  });

  test('a save names the session the chat left only on a switch', async () => {
    const fake = apiAnswering([], { session: CODEX });
    await storeOf(fake).save(CHAT, CODEX, { session: S1, before: 'msg00000002' });
    await storeOf(fake).save(CHAT, CODEX, null);
    expect(fake.bodies).toEqual([{ chat: CHAT, session: CODEX, left: { session: S1, before: 'msg00000002' } }, { chat: CHAT, session: CODEX }]);
  });
});
