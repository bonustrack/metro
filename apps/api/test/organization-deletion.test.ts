import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { sql } from 'drizzle-orm';
import { log } from '@metro-labs/core/log';
import { AGENTS_LEFT, SIGNED_IN_HERE } from '../src/admin-organizations.ts';
import { harness, type Harness } from './metro-accounts-fixture.ts';
import { GONE, ONLY_GONE, OPERATOR, ORG_GONE, ORG_KEPT, SHARED, everyRow, organizationColumns, seedOrganizations } from './organization-deletion-fixture.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS, addAgent, addRemoteAgent } from './pglite-db.ts';

type Rows = Map<string, string[]>;

let h: Harness;

beforeAll(async () => {
  process.env.OPERATOR_USER_ID = OPERATOR;
  h = await harness();
}, PGLITE_START_MS);

afterAll(async () => {
  delete process.env.OPERATOR_USER_ID;
  await h.close();
});

beforeEach(async () => {
  await h.held.reset();
  await seedOrganizations(h.held.db);
}, PGLITE_STEP_MS);

const operator = (organization = ORG_KEPT): string => h.bearer({ sub: OPERATOR, org_id: organization, role: 'admin' });
const pathOf = (id: string): string => `/api/admin/organizations/${id}/deletion`;

async function view(bearer = operator(), id = ORG_GONE): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await h.json('GET', pathOf(id), undefined, bearer);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const remove = (body: unknown, bearer = operator(), id = ORG_GONE): Promise<Response> => h.json('POST', pathOf(id), body, bearer);

const marked = (rows: Rows): string[] => [...rows].flatMap(([table, list]) => list.filter((row) => row.includes(GONE)).map((row) => `${table} ${row}`));

const without = (rows: Rows, table: string): Rows => new Map([...rows].filter(([name]) => name !== table));

const unmarked = (rows: Rows): Rows => new Map([...rows].map(([table, list]) => [table, list.filter((row) => !row.includes(GONE))]));

const userRow = (rows: Rows, id: string): Record<string, unknown> | undefined =>
  (rows.get('users') ?? []).map((row) => JSON.parse(row) as Record<string, unknown>).find((row) => row.id === id);

const COUNTS = {
  agents: 0,
  memberships: 2,
  chats: 1,
  chat_tags: 1,
  chat_views: 1,
  routines: 1,
  skill_sources: 1,
  skills: 1,
  skill_blobs: 1,
  memory_notes: 2,
  memory_imports: 1,
  memory_reads: 1,
  memory_stores: 1,
  roles: 1,
  item_grants: 1,
  member_tokens: 1,
  agent_sessions: 1,
  agent_ledgers: 1,
  connectors: 1,
  connector_subscriptions: 1,
  connector_events: 1,
  agent_keys: 1,
  agent_tokens: 1,
  agent_nonces: 1,
  mcp_approvals: 1,
  mcp_calls: 1,
  skill_uses: 1,
  model_connections: 1,
  model_routes: 2,
  model_hosts: 1,
  model_calls: 1,
  model_windows: 1,
  oauth_grants: 1,
  push_outbox: 1,
  aws_connections: 1,
  aws_external_ids: 1,
};

describe('the operator deletes an organization', () => {
  test('the view names the organization, its members by email and a count per table, never a secret', async () => {
    const { status, body } = await view();
    expect(status).toBe(200);
    expect(body).toEqual({
      organization: { id: ORG_GONE, slug: 'snapshot-labs', name: 'Snapshot Labs' },
      deletable: true,
      reason: null,
      members: [
        { email: 'leaving@example.com', name: 'Lea Leaving', role: 'member' },
        { email: 'shared@example.com', name: 'Sam Shared', role: 'admin' },
      ],
      agents: [],
      counts: COUNTS,
    });
    expect(JSON.stringify(body)).not.toContain('sealed');
  });

  test('every table that names an organization holds a row of the one being deleted before', async () => {
    const before = await everyRow(h.held.db);
    const columns = (await organizationColumns(h.held.db)).filter((c) => !(c.table === 'agents' && c.column === 'owner'));
    expect(columns.length).toBeGreaterThan(20);
    const empty = columns.filter(({ table, column }) => !(before.get(table) ?? []).some((row) => row.includes(`"${column}":"${ORG_GONE}"`)));
    expect(empty).toEqual([]);
  });

  test('deleting takes every row of the organization in one step and leaves the other organization untouched', async () => {
    const before = await everyRow(h.held.db);
    const info = spyOn(log, 'info');
    try {
      const res = await remove({ confirm: 'snapshot-labs' });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ deleted: true, organization: { id: ORG_GONE, slug: 'snapshot-labs', name: 'Snapshot Labs' }, counts: COUNTS });
      const lines = info.mock.calls.filter((call) => call[1] === 'admin: organization deleted');
      expect(lines).toEqual([[{ by: OPERATOR, organization: ORG_GONE, slug: 'snapshot-labs', counts: COUNTS, cleared: 1 }, 'admin: organization deleted']]);
    } finally {
      info.mockRestore();
    }
    const after = await everyRow(h.held.db);
    expect(marked(after)).toEqual([]);
    expect(without(after, 'users')).toEqual(without(unmarked(before), 'users'));
    expect(after.get('users')?.length).toBe(before.get('users')?.length);
    expect(userRow(after, ONLY_GONE)?.last_organization).toBeNull();
    expect(userRow(after, SHARED)?.last_organization).toBe(ORG_KEPT);
    expect((await view()).status).toBe(404);
  });

  test('a failure halfway leaves everything in place, since it is one transaction', async () => {
    const db = h.held.db;
    await db.execute(sql.raw(`CREATE FUNCTION refuse_delete() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'refused in the test'; END $$ LANGUAGE plpgsql`));
    await db.execute(sql.raw('CREATE TRIGGER refuse_delete BEFORE DELETE ON aws_external_ids FOR EACH ROW EXECUTE FUNCTION refuse_delete()'));
    try {
      const before = await everyRow(db);
      expect((await remove({ confirm: 'snapshot-labs' })).status).toBe(500);
      expect(await everyRow(db)).toEqual(before);
    } finally {
      await db.execute(sql.raw('DROP TRIGGER refuse_delete ON aws_external_ids'));
      await db.execute(sql.raw('DROP FUNCTION refuse_delete()'));
    }
  });

  test('the organization id confirms too', async () => {
    expect((await remove({ confirm: ORG_GONE })).status).toBe(200);
    expect(marked(await everyRow(h.held.db))).toEqual([]);
  });

  test('it is refused while the organization has any agent, with or without a server, and nothing is deleted', async () => {
    await addRemoteAgent(h.held.db, 'remote00001', ORG_GONE, 'Helper');
    await addAgent(h.held.db, 'boxagent001', ORG_GONE);
    const { body } = await view();
    expect(body.deletable).toBe(false);
    expect(body.reason).toBe(AGENTS_LEFT);
    expect(body.agents).toEqual([
      { id: 'remote00001', name: 'Helper', kind: 'remote' },
      { id: 'boxagent001', name: null, kind: 'box' },
    ]);
    const before = await everyRow(h.held.db);
    const res = await remove({ confirm: 'snapshot-labs' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: AGENTS_LEFT });
    expect(await everyRow(h.held.db)).toEqual(before);
  });

  test('a wrong confirmation is a 400 and nothing is deleted', async () => {
    const before = await everyRow(h.held.db);
    for (const body of [{}, { confirm: '' }, { confirm: 'stage-labs' }, { confirm: ORG_KEPT }, { confirm: 'Snapshot Labs' }, { slug: 'snapshot-labs' }]) {
      expect((await remove(body)).status).toBe(400);
    }
    expect(await everyRow(h.held.db)).toEqual(before);
  });

  test('only the operator may read or delete, and an unknown organization is 404', async () => {
    const before = await everyRow(h.held.db);
    const admin = h.bearer({ sub: SHARED, org_id: ORG_GONE, role: 'admin' });
    expect((await h.json('GET', pathOf(ORG_GONE))).status).toBe(401);
    expect((await view(admin)).status).toBe(403);
    expect((await remove({ confirm: 'snapshot-labs' }, admin)).status).toBe(403);
    expect((await h.json('POST', pathOf(ORG_GONE), { confirm: 'snapshot-labs' })).status).toBe(401);
    expect(await everyRow(h.held.db)).toEqual(before);
    const nowhere = 'org_01KNOWHERE000000000000000';
    expect((await view(operator(), nowhere)).status).toBe(404);
    expect((await remove({ confirm: nowhere }, operator(), nowhere)).status).toBe(404);
    expect((await h.json('PUT', pathOf(ORG_GONE), {}, operator())).status).toBe(405);
  });

  test('the operator cannot delete the organization their own session is in', async () => {
    const inside = operator(ORG_GONE);
    const { body } = await view(inside);
    expect(body.deletable).toBe(false);
    expect(body.reason).toBe(SIGNED_IN_HERE);
    const before = await everyRow(h.held.db);
    const res = await remove({ confirm: 'snapshot-labs' }, inside);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: SIGNED_IN_HERE });
    expect(await everyRow(h.held.db)).toEqual(before);
  });
});
