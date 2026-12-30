import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { AuthError, HttpError } from '@metro-labs/client/api/client';
import type { LiveHandlers, LiveNotice } from '@metro-labs/client/api/live';
import { liveNoticeOf } from '@metro-labs/client/api/live';
import { accountScopeIdentity, clearAccount, storeAccount, type Account } from '@metro-labs/client/auth/account';
import { configurePlatform, memoryKeyValue } from '@metro-labs/client/platform';
import { applyNotice, followChanges, refreshMissed, type LiveDeps } from '../src/lib/live-updates.ts';
import { SAFETY_POLL_MS } from '../src/lib/live-state.ts';

const ORG = 'org_01STAGELABS0';
const CHAT = 'chat0000001';
const OTHER = 'chat0000002';
const AGENT = 'agent000001';
const REMOTE = 'agent000002';

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = (organization: string): string => `${b64({ alg: 'RS256' })}.${b64({ sub: 'user_1', sid: 'session_1', org_id: organization, role: 'admin', exp: 4_102_444_800 })}.sig`;
const account = (organization: string): Account => ({
  accessToken: token(organization), refreshToken: 'rt', organization, organizationName: null, organizationSlug: null, role: 'admin',
  user: { id: 'user_1', email: null, name: null, picture: null },
});

const org = (...parts: string[]): string[] => ['org', ORG, ...parts];
const scope = (): string => String(accountScopeIdentity());

function keys(): Record<string, string[]> {
  return {
    list: org('chats'),
    chat: org('chat', CHAT),
    other: org('chat', OTHER),
    view: org('chat-view'),
    access: org('own-access-approvals', scope()),
    remote: org('remote-approvals', scope(), REMOTE),
    remoteOther: org('remote-approvals', scope(), AGENT),
    box: ['approvals', 'https://emma.ts.net'],
    routines: org('routines'),
    routine: org('routines', 'routine0001'),
    servers: org('servers'),
    usage: org('usage', AGENT, '24h'),
  };
}

function seeded(at = 1_000): QueryClient {
  const client = new QueryClient();
  for (const key of Object.values(keys())) client.setQueryData(key, key[2] === 'servers' ? [{ id: AGENT, host: 'emma.ts.net' }] : ['data'], { updatedAt: at });
  return client;
}

const invalidated = (client: QueryClient): string[] => Object.entries(keys()).flatMap(([name, key]) => (client.getQueryState(key)?.isInvalidated === true ? [name] : []));

beforeEach(() => {
  configurePlatform({ kv: memoryKeyValue(), tabKv: memoryKeyValue() });
  storeAccount(account(ORG));
});

afterEach(() => {
  clearAccount();
});

describe('a live notice refreshes exactly what it names', () => {
  const after = (notice: LiveNotice): { client: QueryClient; later: number[] } => {
    const client = seeded();
    const later: number[] = [];
    applyNotice(client, notice, { later: (run, ms) => { later.push(ms); run(); } });
    return { client, later };
  };

  test('a chat refreshes that chat and the chat list, never another chat', () => {
    expect(invalidated(after({ t: 'chat', chat: CHAT }).client)).toEqual(['list', 'chat']);
  });

  test('the list refreshes the list and its view, the access approvals and the routines their own lists', () => {
    expect(invalidated(after({ t: 'chats' }).client)).toEqual(['list', 'view']);
    expect(invalidated(after({ t: 'chats', tags: true }).client)).toEqual(['list', 'chat', 'other', 'view']);
    expect(invalidated(after({ t: 'access' }).client)).toEqual(['access']);
    expect(invalidated(after({ t: 'routines' }).client)).toEqual(['routines', 'routine']);
  });

  test('approvals refresh that agent’s list, and a box’s list a moment later, once its server had the time to get it', () => {
    const remote = after({ t: 'approvals', agent: REMOTE });
    expect(invalidated(remote.client)).toEqual(['remote']);
    expect(remote.later).toEqual([]);
    const box = after({ t: 'approvals', agent: AGENT });
    expect(invalidated(box.client)).toEqual(['remoteOther', 'box']);
    expect(box.later).toEqual([2_000]);
  });

  test('a notice that is not one Metro knows is read as nothing', () => {
    expect(liveNoticeOf('{"t":"chat","chat":"chat0000001"}')).toEqual({ t: 'chat', chat: CHAT });
    expect(liveNoticeOf('{"t":"chat","chat":"../etc"}')).toBeNull();
    expect(liveNoticeOf('{"t":"approvals","agent":"agent000001","text":"secret"}')).toEqual({ t: 'approvals', agent: AGENT });
    expect(liveNoticeOf('{"t":"wipe"}')).toBeNull();
    expect(liveNoticeOf('not json')).toBeNull();
  });

  test('on each new stream, only what was read before it opened and that the stream covers is read again', async () => {
    const client = seeded(1_000);
    client.setQueryData(keys().chat, ['fresh'], { updatedAt: 5_000 });
    await refreshMissed(client, 2_000);
    expect(invalidated(client)).toEqual(['list', 'other', 'view', 'access', 'remote', 'remoteOther', 'box', 'routines', 'routine']);
  });
});

type Step = (handlers: LiveHandlers) => Promise<void>;

function run(steps: Step[], clock: { at: number }): { waits: number[]; seen: string[]; done: (client: QueryClient) => Promise<void> } {
  const waits: number[] = [];
  const seen: string[] = [];
  const control = new AbortController();
  const deps: LiveDeps = {
    follow: (_signal, handlers) => {
      const step = steps.shift();
      if (step === undefined) {
        control.abort();
        return Promise.resolve();
      }
      return step(handlers);
    },
    wait: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
    later: (go) => {
      go();
    },
    now: () => clock.at,
    spread: () => 7,
  };
  return { waits, seen, done: (client) => followChanges(client, control.signal, deps) };
}

describe('the live stream of the page', () => {
  test('it opens again at once after a stream that lived, and waits longer after each one that failed', async () => {
    const clock = { at: 10_000 };
    const lived: Step = (handlers) => {
      handlers.onOpen();
      handlers.onNotice({ t: 'chat', chat: CHAT });
      clock.at += 10 * 60_000;
      return Promise.resolve();
    };
    const refused: Step = () => Promise.reject(new HttpError('busy', 429));
    const flow = run([lived, refused, refused, () => Promise.reject(new Error('Failed to reach Metro.')), lived, refused], clock);
    const client = seeded(1_000);
    await flow.done(client);
    expect(flow.waits).toEqual([7, 2_000, 4_000, 8_000, 7, 2_000]);
    expect(invalidated(client)).toContain('chat');
  });

  test('a signed-out person or a switched tab stops the stream for good, and the slow poll is the minute-long safety net', async () => {
    const clock = { at: 0 };
    const out = run([() => Promise.reject(new AuthError('not signed in'))], clock);
    await out.done(seeded());
    expect(out.waits).toEqual([]);
    const moved = run([(handlers) => {
      storeAccount(account('org_01SNAPSHOT00'));
      handlers.checkAccount?.();
      return Promise.resolve();
    }], clock);
    await moved.done(seeded());
    expect(moved.waits).toEqual([]);
    expect(SAFETY_POLL_MS).toBe(60_000);
  });
});
