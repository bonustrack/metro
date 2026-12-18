import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { Database } from '../src/db/client.ts';
import * as schema from '../src/db/schema.ts';

export const PGLITE_START_MS = 60_000;
export const PGLITE_STEP_MS = 20_000;

export const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
const TABLES = ['auth_spent_tokens', 'auth_sessions', 'identities', 'memberships', 'push_outbox', 'push_devices', 'oauth_grants', 'model_calls', 'model_windows', 'model_routes', 'model_connections', 'model_hosts', 'mcp_calls', 'skill_uses', 'mcp_approvals', 'agent_nonces', 'agent_tokens', 'agent_keys', 'connector_agents', 'connectors', 'aws_connections', 'aws_external_ids', 'organizations', 'users', 'agents'];

export interface TestDb {
  db: Database;
  client: PGlite;
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

export function emptyDb() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const migrateTo = async (last?: number): Promise<void> => {
    if (last === undefined) return migrate(db, { migrationsFolder: MIGRATIONS });
    const dir = mkdtempSync(join(tmpdir(), 'metro-migrations-'));
    try {
      cpSync(MIGRATIONS, dir, { recursive: true });
      const path = join(dir, 'meta', '_journal.json');
      const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { idx: number }[] };
      journal.entries = journal.entries.filter((entry) => entry.idx <= last);
      writeFileSync(path, JSON.stringify(journal));
      await migrate(db, { migrationsFolder: dir });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  return { client, db, migrateTo };
}

export async function testDb(): Promise<TestDb> {
  const { client, db, migrateTo } = emptyDb();
  await migrateTo();
  return {
    db,
    client,
    reset: async () => {
      await client.exec(`TRUNCATE ${TABLES.map((table) => `"${table}"`).join(', ')} CASCADE`);
    },
    close: () => client.close(),
  };
}

export async function addAgent(db: Database, id: string, owner: string, host = `${id.toLowerCase()}.tail0000.ts.net`): Promise<void> {
  await db.execute(sql`INSERT INTO agents (id, owner, host, added_at, slug) VALUES (${id}, ${owner}, ${host}, '2026-10-09T00:00:00.000Z', ${id.toLowerCase()})`);
}

export async function addRemoteAgent(db: Database, id: string, owner: string, name = 'Remote'): Promise<void> {
  await db.insert(schema.agents).values({ id, owner, kind: 'remote', host: null, name, addedAt: '2026-10-23T00:00:00.000Z', slug: id.toLowerCase() });
}

export const refused = async (client: PGlite, query: string, params: unknown[] = []): Promise<boolean> => client.query(query, params).then(() => false, () => true);

export const rows = async (client: PGlite, table: string): Promise<Record<string, unknown>[]> => (await client.query<Record<string, unknown>>(`SELECT * FROM ${table} ORDER BY 1`)).rows;
