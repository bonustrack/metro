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
const ORG = 'org_01READS00000000';
const AGENT = 'agent000001';
const USER = 'user_01READER';
const NOTE = 'note0000001';
const DAY = '2026-12-10';

function through(dir: string, last: number): void {
  cpSync(DIR, dir, { recursive: true });
  const path = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((entry) => entry.idx <= last);
  writeFileSync(path, JSON.stringify(journal));
}

const refused = async (client: PGlite, query: string, params: unknown[] = []): Promise<boolean> => client.query(query, params).then(() => false, () => true);

const AGENT_READ = `INSERT INTO memory_reads (owner, agent, note, day, reads, last_at) VALUES ($1, $2, $3, $4, 1, 5)
  ON CONFLICT (agent, note, day) DO UPDATE SET reads = memory_reads.reads + excluded.reads, last_at = greatest(memory_reads.last_at, excluded.last_at)`;

const PERSON_READ = `INSERT INTO memory_reads (owner, user_id, note, day, reads, last_at) VALUES ($1, $2, $3, $4, 1, 7)
  ON CONFLICT (user_id, note, day) DO UPDATE SET reads = memory_reads.reads + excluded.reads, last_at = greatest(memory_reads.last_at, excluded.last_at)`;

const counts = async (client: PGlite): Promise<unknown[]> => (await client.query('SELECT agent, user_id, reads FROM memory_reads ORDER BY agent NULLS LAST')).rows;

test("0054 lets a read be a person's, and the agent upsert of the running code keeps working", async () => {
  const before = mkdtempSync(join(tmpdir(), 'metro-reads-53-'));
  const client = new PGlite();
  const db = drizzle(client, { schema });
  try {
    through(before, 53);
    await migrate(db, { migrationsFolder: before });
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'reads', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, name, added_at, slug) VALUES ($1, $2, 'box', 'tony.example', 'Tony', 'now', 'tony')", [AGENT, ORG]);
    await client.query(AGENT_READ, [ORG, AGENT, NOTE, DAY]);
    await migrate(db, { migrationsFolder: DIR });

    await client.query(AGENT_READ, [ORG, AGENT, NOTE, DAY]);
    await client.query(PERSON_READ, [ORG, USER, NOTE, DAY]);
    await client.query(PERSON_READ, [ORG, USER, NOTE, DAY]);
    expect(await counts(client)).toEqual([
      { agent: AGENT, user_id: null, reads: 2 },
      { agent: null, user_id: USER, reads: 2 },
    ]);
    expect(await refused(client, 'INSERT INTO memory_reads (owner, agent, user_id, note, day, reads, last_at) VALUES ($1, $2, $3, $4, $5, 1, 1)', [ORG, AGENT, USER, 'note0000002', DAY])).toBe(true);
    expect(await refused(client, 'INSERT INTO memory_reads (owner, note, day, reads, last_at) VALUES ($1, $2, $3, 1, 1)', [ORG, 'note0000003', DAY])).toBe(true);

    await client.query('DELETE FROM agents WHERE id = $1', [AGENT]);
    expect(await counts(client)).toEqual([{ agent: null, user_id: USER, reads: 2 }]);
    await client.query('DELETE FROM organizations WHERE id = $1', [ORG]);
    expect(await counts(client)).toEqual([]);
  } finally {
    await client.close();
    rmSync(before, { recursive: true, force: true });
  }
}, PGLITE_START_MS);
