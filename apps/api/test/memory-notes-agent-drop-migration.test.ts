import { expect, test } from 'bun:test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { memoryKeys, openPath, pathHash, sealPath } from '@metro-labs/connectors/memory-seal';
import * as schema from '../src/db/schema.ts';
import { PGLITE_START_MS } from './pglite-db.ts';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
const ORG = 'org_01MEMORY0000000';
const KEYS = memoryKeys(Buffer.alloc(32, 7));

function through(dir: string, last: number): void {
  cpSync(DIR, dir, { recursive: true });
  const path = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((entry) => entry.idx <= last);
  writeFileSync(path, JSON.stringify(journal));
}

const refused = async (client: PGlite, query: string): Promise<boolean> => client.query(query).then(() => false, () => true);

const insertNote = (id: string, columns: string, values: string, path: string): string =>
  `INSERT INTO memory_notes (id, owner, ${columns}, path_hash, path, revision, size, seq, updated_at, updated_kind) VALUES ('${id}', '${ORG}', ${values}, '${pathHash(KEYS, ORG, 'agent000001', path)}', '${sealPath(KEYS, { owner: ORG, space: 'agent000001', note: id }, path)}', 1, 3, nextval('memory_notes_seq'), 1, 'agent')`;

test('0050 drops the agent column and the trigger, keeps every note in its collection, and refuses a note without one', async () => {
  const before = mkdtempSync(join(tmpdir(), 'metro-memory-49-'));
  const client = new PGlite();
  const db = drizzle(client, { schema });
  try {
    through(before, 49);
    await migrate(db, { migrationsFolder: before });
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'memory', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, name, added_at, slug) VALUES ('agent000001', $1, 'box', 'tony.example', 'Tony', 'now', 'tony')", [ORG]);
    await client.query(insertNote('note0000002', 'agent', "'agent000001'", 'people/less.md'));
    await client.query(insertNote('note0000001', 'agent, store', "'agent000001', 'agent000001'", 'MEMORY.md'));
    await client.query(insertNote('note0000003', 'store', "'agent000001'", 'people/ana.md'));
    await migrate(db, { migrationsFolder: DIR });

    const columns = (await client.query<{ column_name: string; is_nullable: string }>("SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name = 'memory_notes' AND column_name IN ('agent', 'store')")).rows;
    expect(columns).toEqual([{ column_name: 'store', is_nullable: 'NO' }]);
    expect((await client.query("SELECT 1 FROM pg_trigger WHERE tgname = 'memory_notes_fill_store'")).rows).toEqual([]);
    expect((await client.query("SELECT 1 FROM pg_proc WHERE proname = 'memory_notes_fill_store'")).rows).toEqual([]);
    const notes = (await client.query<{ id: string; store: string; path: string }>('SELECT id, store, path FROM memory_notes ORDER BY id')).rows;
    expect(notes.map((row) => [row.id, row.store, openPath(KEYS, { owner: ORG, space: row.store, note: row.id }, row.path)])).toEqual([
      ['note0000001', 'agent000001', 'MEMORY.md'],
      ['note0000002', 'agent000001', 'people/less.md'],
      ['note0000003', 'agent000001', 'people/ana.md'],
    ]);
    expect(await refused(client, insertNote('note0000004', 'agent', "'agent000001'", 'a.md'))).toBe(true);
    expect(await refused(client, "INSERT INTO memory_notes (id, owner, path_hash, path, revision, size, seq, updated_at, updated_kind) VALUES ('note0000005', 'org_01MEMORY0000000', 'h', 'v1.x', 1, 3, nextval('memory_notes_seq'), 1, 'agent')")).toBe(true);
    expect(await refused(client, insertNote('note0000006', 'store', "'agent000001'", 'b.md'))).toBe(false);
  } finally {
    await client.close();
    rmSync(before, { recursive: true, force: true });
  }
}, PGLITE_START_MS);
