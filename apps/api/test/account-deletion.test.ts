import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { addMember } from '../src/db/memberships.ts';
import { accountId } from '../src/db/account-ids.ts';
import * as s from '../src/db/schema.ts';
import { ADMIN, claimsOf, harness, NOW, ORG, OTHER_ORG, type Harness, type TokenBody } from './metro-accounts-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';

const AGENT = 'agentstage1';
let h: Harness;
let ana: TokenBody;
const ended: string[] = [];

beforeAll(async () => {
  h = await harness();
  h.deps.signedOut = (id) => { ended.push(id); };
}, PGLITE_START_MS);

beforeEach(async () => {
  await h.seed();
  h.clock.now = NOW;
  ended.length = 0;
  await h.held.db.insert(s.agents).values({ id: AGENT, owner: ORG, host: 'andy.example.net', name: 'Andy', addedAt: 'x', slug: 'andy' });
  await addMember(h.held.db, { organization: ORG, email: 'ana@example.com', role: 'member', by: ADMIN, now: NOW });
  ana = await h.tokens('google', claimsOf('google'));
}, PGLITE_STEP_MS);

afterAll(() => h.close());

const remove = (bearer: string | undefined, confirm = 'ana@example.com'): Promise<Response> => h.json('POST', '/api/auth/account/deletion', { confirm }, bearer);
const errorOf = async (res: Response): Promise<string> => ((await res.json()) as { error: string }).error;

async function chat(id: string, createdBy: string, shared: 'private' | 'organization' = 'private'): Promise<void> {
  await h.held.db.insert(s.chats).values({ id, owner: ORG, agent: AGENT, createdBy, title: 'v1.sealed', shared, createdAt: NOW, updatedAt: NOW });
  await h.held.db.insert(s.chatMessages).values({ id: `m-${id}`, chat: id, seq: 1, role: 'user', author: ana.user.id, body: 'v1.sealed', at: NOW });
}

const chatIds = async (): Promise<string[]> => (await h.held.db.select({ id: s.chats.id }).from(s.chats)).map((row) => row.id).sort();
const userRow = (id: string): Promise<unknown[]> => h.held.db.select().from(s.users).where(eq(s.users.id, id));

describe('deleting your own account', () => {
  test('private chats and every personal row go, shared chats stay and no longer lead to a person', async () => {
    const me = ana.user.id;
    await chat('alone', me);
    await chat('withada', me);
    await chat('everyone', me, 'organization');
    await chat('adas', ADMIN);
    await h.held.db.insert(s.chatMembers).values([
      { chat: 'withada', userId: ADMIN, addedBy: me, addedAt: NOW },
      { chat: 'adas', userId: me, addedBy: ADMIN, addedAt: NOW },
    ]);
    await h.held.db.insert(s.chatPins).values({ chat: 'everyone', userId: me, pinnedAt: NOW });
    await h.held.db.insert(s.chatReads).values({ chat: 'everyone', userId: me, seenSeq: 1 });
    await h.held.db.insert(s.chatViews).values({ owner: ORG, userId: me, updatedAt: NOW });
    await h.held.db.insert(s.pushDevices).values({ id: 'device1', userId: me, token: 'ExponentPushToken[a]', platform: 'android', createdAt: NOW, lastSeenAt: NOW });
    const res = await remove(ana.accessToken, ' Ana@Example.com ');
    expect([res.status, await res.json()]).toEqual([200, { deleted: true }]);
    expect(await chatIds()).toEqual(['adas', 'everyone', 'withada']);
    expect(await userRow(me)).toEqual([]);
    for (const table of [s.identities, s.authSessions, s.chatPins, s.chatReads, s.chatViews, s.pushDevices]) expect(await h.held.db.$count(table, eq(table.userId, me))).toBe(0);
    expect(await h.held.db.$count(s.memberships, eq(s.memberships.userId, me))).toBe(0);
    expect((await h.held.db.select({ user: s.chatMembers.userId }).from(s.chatMembers)).map((row) => row.user)).toEqual([ADMIN]);
    expect(ended.length).toBeGreaterThan(0);
    expect((await h.json('POST', '/api/auth/refresh', { refreshToken: ana.refreshToken, organization: ORG })).status).toBe(401);
    expect((await remove(ana.accessToken)).status).toBe(404);
  });

  test('a wrong confirmation, no sign-in and a GET change nothing', async () => {
    expect((await remove(ana.accessToken, 'someone@example.com')).status).toBe(400);
    expect((await remove(ana.accessToken, '')).status).toBe(400);
    expect((await remove(undefined)).status).toBe(401);
    expect((await h.json('GET', '/api/auth/account/deletion', undefined, ana.accessToken)).status).toBe(405);
    expect(await userRow(ana.user.id)).toHaveLength(1);
  });

  test('the only admin of an organization with other members is told to name another admin, and nothing is deleted', async () => {
    await h.held.db.insert(s.chats).values({ id: 'adas', owner: ORG, agent: AGENT, createdBy: ADMIN, title: 'v1.sealed', createdAt: NOW, updatedAt: NOW });
    const res = await remove(h.bearer({ sub: ADMIN, org_id: ORG, role: 'admin' }), 'admin@example.com');
    expect([res.status, await errorOf(res)]).toEqual([409, 'You are the only admin of Stage Labs. Make another member an admin first, then delete your account.']);
    expect(await chatIds()).toEqual(['adas']);
    expect(await userRow(ADMIN)).toHaveLength(1);
  });

  test('an organization with nobody else goes with its last member, once it has no agent', async () => {
    const me = ana.user.id;
    await h.held.db.insert(s.memberships).values({ id: accountId('om', NOW + 1), organization: OTHER_ORG, userId: me, role: 'admin', createdAt: NOW, updatedAt: NOW });
    await h.held.db.insert(s.agents).values({ id: 'agentother1', owner: OTHER_ORG, host: 'bea.example.net', name: 'Bea', addedAt: 'x', slug: 'bea' });
    const refused = await remove(ana.accessToken);
    expect([refused.status, await errorOf(refused)]).toEqual([409, 'Elsewhere has only you and still has agents. Delete its agents first, then delete your account.']);
    await h.held.db.delete(s.agents).where(eq(s.agents.id, 'agentother1'));
    expect((await remove(ana.accessToken)).status).toBe(200);
    expect((await h.held.db.select({ id: s.organizations.id }).from(s.organizations)).map((row) => row.id)).toEqual([ORG]);
  });

  test('the operator is refused', async () => {
    const before = process.env.OPERATOR_USER_ID;
    process.env.OPERATOR_USER_ID = ana.user.id;
    try {
      expect((await remove(ana.accessToken)).status).toBe(403);
    } finally {
      if (before === undefined) delete process.env.OPERATOR_USER_ID;
      else process.env.OPERATOR_USER_ID = before;
    }
    expect(await userRow(ana.user.id)).toHaveLength(1);
  });
});
