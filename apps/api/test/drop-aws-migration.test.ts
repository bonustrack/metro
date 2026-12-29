import { expect, test } from 'bun:test';
import { emptyDb, PGLITE_START_MS, rows } from './pglite-db.ts';

const GONE = ['instance_id', 'launch_region', 'launched_at', 'aws_connection'];
const TABLES = ['aws_connections', 'aws_external_ids'];

test('0080 drops the four AWS columns and the two AWS tables, and keeps every agent, column, index and constraint', async () => {
  const { client, migrateTo } = emptyDb();
  const columns = async (): Promise<string[]> => (await client.query<{ name: string }>("SELECT table_name || '.' || column_name AS name FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1")).rows.map((row) => row.name);
  const rules = async (): Promise<string[]> => (await client.query<{ rule: string }>("SELECT pg_get_constraintdef(oid) AS rule FROM pg_constraint WHERE conrelid = 'agents'::regclass UNION SELECT indexdef FROM pg_indexes WHERE tablename = 'agents' ORDER BY 1")).rows.map((row) => row.rule);
  try {
    await migrateTo(79);
    await client.exec(`INSERT INTO agents (id, owner, kind, host, name, added_at, slug, instance_id, launch_region, launched_at, aws_connection) VALUES ('agent000001', 'org_a', 'box', 'tony.example', 'Tony', 'now', 'tony', 'i-0fixture', 'us-east-1', 'then', 'aws00000001');
      INSERT INTO agents (id, owner, kind, name, added_at, slug) VALUES ('agent000002', 'org_a', 'remote', 'Ana', 'now', 'ana');
      INSERT INTO aws_connections (id, owner, account_id, role_arn, added_at) VALUES ('aws00000001', 'org_a', '123456789012', 'arn:fixture', 'now');
      INSERT INTO aws_external_ids (owner, external_id, created_at) VALUES ('org_a', 'external', 'now');`);
    const before = { columns: await columns(), rules: await rules(), agents: await rows(client, 'agents') };
    await migrateTo(80);
    expect(await columns()).toEqual(before.columns.filter((name) => !TABLES.includes(name.split('.')[0] ?? '') && !GONE.some((column) => name === `agents.${column}`)));
    expect(await rules()).toEqual(before.rules);
    expect(await rows(client, 'agents')).toEqual(before.agents.map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => !GONE.includes(column)))));
  } finally {
    await client.close();
  }
}, PGLITE_START_MS);
