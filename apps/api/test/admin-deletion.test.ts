import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import type { Server } from 'node:http';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { JwksKeys } from '@metro-labs/http/user-token';
import { handleAdminApiRequest, type AdminApiDeps } from '../src/admin.ts';
import type { DeletionRow } from '../src/db/servers.ts';
import { namedOrganizations } from './directory-fake.ts';
import { memorySlugs } from './slug-fake.ts';
import { memoryOrgAvatars } from './org-avatars-fake.ts';
import { memoryUsers } from './users-fake.ts';
import { fakeIssuer, sessionClaims, type FakeIssuer } from '../../../packages/http/test/token-fixture.ts';
import { serve } from './identity-helper.ts';

const OPERATOR_ORG = 'org_01STAGELABS00000';
const CLIENT_ORG = 'org_01CLIENT00000000';
const OPERATOR = 'user_01ABC';
const CLIENT_ADMIN = 'user_02BOB';
const AGENT = 'srv00000001';
const HOST = 'throwaway.agents.metro.box';
const agentRow = (): DeletionRow => ({ id: AGENT, owner: CLIENT_ORG, host: HOST, name: 'throwaway-50' });

let issuer: FakeIssuer;
let server: Server;
let base = '';
let deps: AdminApiDeps;
let rows: Record<string, DeletionRow> = {};
let lookups: string[] = [];
let removed: string[] = [];

beforeAll(async () => {
  issuer = await fakeIssuer();
  process.env.OPERATOR_USER_ID = OPERATOR;
  deps = {
    directory: namedOrganizations([{ id: OPERATOR_ORG, name: 'Stage Labs', createdAt: null }, { id: CLIENT_ORG, name: 'Client Co', createdAt: null }]),
    keys: new JwksKeys(issuer.url),
    slugs: memorySlugs(),
    orgAvatars: memoryOrgAvatars(),
    users: memoryUsers(),
    agents: () => Promise.resolve([]),
    deletion: {
      lookup: (id) => {
        lookups.push(id);
        const row = rows[id];
        return row === undefined ? Promise.reject(new ApiError('no such server', 404)) : Promise.resolve(row);
      },
      remove: (owner, id) => {
        removed.push(`${owner} ${id}`);
        return Promise.resolve({ id, host: HOST });
      },
    },
    organizationDeletion: { holdings: () => Promise.resolve(null), remove: () => Promise.resolve(null) },
  };
  await deps.users.noteLogin({ id: OPERATOR, email: 'admin@stage.box', name: 'Stage Labs', picture: null, createdAt: '2026-09-01T10:00:00.000Z' }, '2026-09-29T10:00:00.000Z');
  await deps.users.noteLogin({ id: CLIENT_ADMIN, email: 'bob@client.example', name: 'Bob', picture: null, createdAt: '2026-09-02T10:00:00.000Z' }, '2026-09-29T10:00:00.000Z');
  await deps.users.setStatus(CLIENT_ADMIN, 'approved');
  ({ server, base } = await serve((req, res) => handleAdminApiRequest(req, res, deps)));
});

afterAll(async () => {
  server.close();
  delete process.env.OPERATOR_USER_ID;
  await issuer.close();
});

beforeEach(() => {
  rows = { [AGENT]: agentRow() };
  lookups = [];
  removed = [];
});

const token = (sub: string, org: string, role: 'admin' | 'member'): string => issuer.mint(sessionClaims({ sub, org_id: org, role }));
const asOperator = (): string => token(OPERATOR, OPERATOR_ORG, 'member');

const call = (method: string, id: string, bearer?: string, body?: unknown): Promise<Response> =>
  fetch(`${base}/api/admin/servers/${id}/deletion`, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(bearer === undefined ? {} : { authorization: `Bearer ${bearer}` }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const CONFIRM = { name: 'throwaway-50' };
const errorOf = async (res: Response): Promise<string> => ((await res.json()) as { error: string }).error;

describe('only the platform admin may use it', () => {
  test('no token is 401, and nothing is looked up', async () => {
    expect((await call('GET', AGENT)).status).toBe(401);
    expect((await call('POST', AGENT, undefined, CONFIRM)).status).toBe(401);
    expect(lookups).toEqual([]);
  });

  test('an admin, or a member, of the organization that owns the server is refused', async () => {
    for (const role of ['admin', 'member'] as const) {
      const bearer = token(CLIENT_ADMIN, CLIENT_ORG, role);
      expect((await call('GET', AGENT, bearer)).status).toBe(403);
      const res = await call('POST', AGENT, bearer, CONFIRM);
      expect(res.status).toBe(403);
      expect(await errorOf(res)).toBe('this page is for the Metro operator');
    }
    expect(lookups).toEqual([]);
    expect(removed).toEqual([]);
  });

  test('a trailing slash, a query string or another method does not get around the check', async () => {
    const bearer = token(CLIENT_ADMIN, CLIENT_ORG, 'admin');
    const headers = { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' };
    for (const suffix of ['/', '?as=operator'])
      expect((await fetch(`${base}/api/admin/servers/${AGENT}/deletion${suffix}`, { method: 'POST', headers, body: JSON.stringify(CONFIRM) })).status).toBe(403);
    expect((await call('PUT', AGENT, bearer, CONFIRM)).status).toBe(403);
    expect(lookups).toEqual([]);
    expect(removed).toEqual([]);
  });
});

describe('the platform admin', () => {
  test('sees whose agent it is while signed in to another organization', async () => {
    const res = await call('GET', AGENT, asOperator());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deletable: true, name: 'throwaway-50', host: HOST, owner: CLIENT_ORG, organizationName: 'Client Co' });
  });

  test('removes an agent of another organization: only its row goes, logged with who and for whom', async () => {
    const info = spyOn(log, 'info');
    try {
      const res = await call('POST', AGENT, asOperator(), CONFIRM);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ deleted: true, name: 'throwaway-50' });
      const who = { by: OPERATOR, owner: CLIENT_ORG, agent: AGENT, host: HOST };
      expect(info).toHaveBeenCalledWith(who, 'deletion: the agent left the list');
      expect(info).toHaveBeenCalledWith(who, 'admin: agent removed for its organization');
    } finally {
      info.mockRestore();
    }
    expect(removed).toEqual([`${CLIENT_ORG} ${AGENT}`]);
  });

  test('the typed name must be the agent name, and the row stays otherwise', async () => {
    for (const body of [{ name: 'Tony' }, {}]) {
      const res = await call('POST', AGENT, asOperator(), body);
      expect(res.status).toBe(400);
      expect(await errorOf(res)).toBe('type the name of the server, throwaway-50, to delete it');
    }
    expect(removed).toEqual([]);
  });

  test('an id no organization lists is a 404', async () => {
    expect((await call('GET', 'srv00000009', asOperator())).status).toBe(404);
    expect((await call('POST', 'srv00000009', asOperator(), CONFIRM)).status).toBe(404);
    expect(removed).toEqual([]);
  });

  test('an unknown method is a 405', async () => {
    expect((await call('DELETE', AGENT, asOperator())).status).toBe(405);
    expect(lookups).toEqual([]);
  });
});
