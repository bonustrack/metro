import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import type { Database } from '../src/db/client.js';
import { awsConnections, awsExternalIds } from '../src/db/schema.js';
import { assignConnector, enrollLegacyAgent, newEnrolledAgent, oauthSecret, opaque, seedConnector, seedLegacyMigration } from './connector-agent-fixture.js';
import { TEST_OWNER } from './identity-helper.js';
import { emptyDb, MIGRATIONS, PGLITE_START_MS } from './pglite-db.js';

const AT = '2026-10-12T00:00:00.000Z';
const DROPPED = ['connector_events', 'connector_migrations'];
const KEPT = ['agents', 'agent_keys', 'agent_nonces', 'agent_nonce_guard', 'connectors', 'connector_agents'];
type Query = (statement: string) => Promise<Record<string, unknown>[]>;

async function seed(db: Database, execute: (statement: string) => Promise<unknown>): Promise<void> {
  const agent = newEnrolledAgent();
  await enrollLegacyAgent(db, agent);
  await seedConnector(db, oauthSecret(Date.now() + 3600_000));
  await assignConnector(db, agent);
  await seedConnector(db, { kind: 'header', targetUrl: 'https://vendor.example/keyed', name: 'Authorization', value: 'Bearer retained-key' }, { id: 'conn0000002', name: 'Migrated connector' });
  await assignConnector(db, agent, 'conn0000002');
  await seedLegacyMigration(db, agent, 'conn0000002');
  await agentNonceStore(() => db, Date.now).consume({ keyId: agent.row.keyId, time: Date.now(), nonce: opaque(), signature: '' }, agent.row.owner);
  await execute(`INSERT INTO users (id, updated_at, name) VALUES ('user_fixture', '${AT}', 'Retained user')`);
  await execute(`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ('${TEST_OWNER}', 'retained-org', '${AT}', '${AT}')`);
  await db.insert(awsConnections).values({ id: 'aws00000001', owner: TEST_OWNER, accountId: '123456789012', roleArn: 'arn:aws:iam::123456789012:role/fixture', addedAt: AT });
  await db.insert(awsExternalIds).values({ owner: TEST_OWNER, externalId: 'retained-external-id', createdAt: AT });
  await execute(`INSERT INTO connector_events (id, owner, connector, agent, actor, action, detail, at) VALUES ('event000001', '${TEST_OWNER}', 'conn0000001', 'agent000001', 'user:fixture', 'connector.created', '{"name":"Calendar"}', '${AT}')`);
}

const tableNames = async (query: Query): Promise<string[]> =>
  (await query('SELECT tablename FROM pg_tables WHERE schemaname = current_schema() ORDER BY tablename')).map((row) => String(row.tablename));

async function retained(query: Query) {
  const names = (await tableNames(query)).filter((name) => !DROPPED.includes(name));
  const rows = await Promise.all(names.map(async (name) => ({
    name,
    rows: await query(`SELECT (to_jsonb(t) - 'migration_operation')::text AS row FROM "${name}" AS t ORDER BY row`),
  })));
  const skip = `table_name NOT IN ('connector_events', 'connector_migrations') AND NOT (table_name = 'connector_agents' AND column_name = 'migration_operation')`;
  const columns = await query(`SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = current_schema() AND ${skip} ORDER BY table_name, ordinal_position`);
  const constraints = await query("SELECT conname, contype, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND conrelid NOT IN (SELECT oid FROM pg_class WHERE relname IN ('connector_events', 'connector_migrations')) ORDER BY conname");
  const indexes = await query("SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = current_schema() AND tablename NOT IN ('connector_events', 'connector_migrations') ORDER BY indexname");
  return { rows, columns, constraints, indexes };
}

test('0010 is journaled and drops only Activity, the migration table and the migration column', () => {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };
  expect(journal.entries.find((entry) => entry.idx === 10)).toMatchObject({ idx: 10, tag: '0010_drop_connector_legacy' });
  const sql = readFileSync(join(MIGRATIONS, '0010_drop_connector_legacy.sql'), 'utf8');
  expect(sql).not.toMatch(/cascade/i);
  expect(sql.match(/^(DROP|ALTER) .*$/gm)).toEqual(['DROP TABLE "connector_events";', 'DROP TABLE "connector_migrations";', 'ALTER TABLE "connector_agents" DROP COLUMN "migration_operation";']);
});

test('0010 removes the legacy objects and keeps every other table, row, column, constraint and index', async () => {
  const { client, db, migrateTo } = emptyDb();
  const query: Query = async (statement) => (await client.query<Record<string, unknown>>(statement)).rows;
  try {
    await migrateTo(9);
    await seed(db, (statement) => client.exec(statement));
    for (const name of [...DROPPED, ...KEPT]) expect((await query(`SELECT * FROM "${name}"`)).length).toBeGreaterThan(0);
    const tables = await tableNames(query);
    const before = await retained(query);
    const receipts = await query('SELECT * FROM drizzle.__drizzle_migrations ORDER BY id');
    await migrateTo(10);
    expect(await tableNames(query)).toEqual(tables.filter((name) => !DROPPED.includes(name)));
    expect(await query("SELECT column_name FROM information_schema.columns WHERE table_name = 'connector_agents' AND column_name = 'migration_operation'")).toEqual([]);
    expect(await retained(query)).toEqual(before);
    const applied = await query('SELECT * FROM drizzle.__drizzle_migrations ORDER BY id');
    expect(applied.slice(0, receipts.length)).toEqual(receipts);
    expect(applied).toHaveLength(receipts.length + 1);
    await migrateTo(10);
    expect(await query('SELECT * FROM drizzle.__drizzle_migrations ORDER BY id')).toEqual(applied);
  } finally {
    await client.close();
  }
}, PGLITE_START_MS);
