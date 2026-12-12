import { expect, test } from 'bun:test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from '../src/db/schema.ts';
import { PGLITE_START_MS } from './pglite-db.ts';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
const ORG = 'org_01TIMES000000000';
const AGENT = 'agent000001';

function through(dir: string, last: number): void {
  cpSync(DIR, dir, { recursive: true });
  const path = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((entry) => entry.idx <= last);
  writeFileSync(path, JSON.stringify(journal));
}

test('0058 adds when a session started and was last active, empty for the files saved before it', async () => {
  const before = mkdtempSync(join(tmpdir(), 'metro-times-57-'));
  const client = new PGlite();
  const db = drizzle(client, { schema });
  try {
    through(before, 57);
    await migrate(db, { migrationsFolder: before });
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'times', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, name, added_at, slug) VALUES ($1, $2, 'box', 'tony.example', 'Tony', 'now', 'tony')", [AGENT, ORG]);
    await client.query("INSERT INTO agent_sessions (id, owner, agent, session, kind, path, size, created_at, updated_at) VALUES ('sess0000001', $1, $2, 's1', 'main', 's1.jsonl', 5, 1, 2)", [ORG, AGENT]);
    await migrate(db, { migrationsFolder: DIR });
    expect((await client.query('SELECT started_at, last_at, size FROM agent_sessions')).rows).toEqual([{ started_at: null, last_at: null, size: 5 }]);
    await client.query("UPDATE agent_sessions SET started_at = 10, last_at = 20 WHERE id = 'sess0000001'");
    expect((await client.query('SELECT started_at, last_at FROM agent_sessions')).rows).toEqual([{ started_at: 10, last_at: 20 }]);
  } finally {
    await client.close();
    rmSync(before, { recursive: true, force: true });
  }
}, PGLITE_START_MS);
