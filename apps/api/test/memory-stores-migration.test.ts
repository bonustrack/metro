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
const ORG = 'org_01MEMORY0000000';

function through(dir: string, last: number): void {
  cpSync(DIR, dir, { recursive: true });
  const path = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((entry) => entry.idx <= last);
  writeFileSync(path, JSON.stringify(journal));
}

const refused = async (client: PGlite, query: string): Promise<boolean> => client.query(query).then(() => false, () => true);

const note = (id: string, columns: string, values: string): string =>
  `INSERT INTO memory_notes (id, owner, ${columns}, path_hash, path, revision, size, seq, updated_at, updated_kind) VALUES ('${id}', '${ORG}', ${values}, 'v1.x', 1, 3, nextval('memory_notes_seq'), 1, 'agent')`;

test('0048 adds stores given to agents, store notes with one owner each, and the writing agent of a version, leaving older rows as they were', async () => {
  const before = mkdtempSync(join(tmpdir(), 'metro-memory-47-'));
  const after = mkdtempSync(join(tmpdir(), 'metro-memory-48-'));
  const client = new PGlite();
  const db = drizzle(client, { schema });
  try {
    through(before, 47);
    through(after, 48);
    await migrate(db, { migrationsFolder: before });
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'memory', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, added_at, slug) VALUES ('agent000001', $1, 'box', 'box.example', 'now', 'box')", [ORG]);
    await client.query(note('note0000001', 'agent', "'agent000001', 'hash-a'"));
    await client.query("INSERT INTO memory_revisions (note, revision, content, size, sha256, created_at, kind, origin) VALUES ('note0000001', 1, 'v1.x', 3, 'x', 1, 'agent', 'box')");
    await migrate(db, { migrationsFolder: after });

    expect((await client.query('SELECT agent, store FROM memory_notes')).rows).toEqual([{ agent: 'agent000001', store: null }]);
    expect((await client.query('SELECT agent FROM memory_revisions')).rows).toEqual([{ agent: null }]);
    await client.query("INSERT INTO memory_stores (id, owner, name, slug, created_at, created_by) VALUES ('store000001', $1, 'Handbook', 'handbook', 1, 'user_01A')", [ORG]);
    await client.query("INSERT INTO memory_store_agents (store, agent, created_at, created_by) VALUES ('store000001', 'agent000001', 1, 'user_01A')");
    expect((await client.query('SELECT policy FROM memory_store_agents')).rows).toEqual([{ policy: '{}' }]);
    await client.query(note('note0000002', 'store', "'store000001', 'hash-a'"));
    await client.query("INSERT INTO memory_revisions (note, revision, content, size, sha256, created_at, kind, origin, agent) VALUES ('note0000002', 1, 'v1.x', 3, 'x', 1, 'agent', 'box', 'agent000001')");

    expect(await refused(client, note('note0000003', 'store', "'store000001', 'hash-a'"))).toBe(true);
    expect(await refused(client, note('note0000003', 'agent, store', "'agent000001', 'store000001', 'hash-c'"))).toBe(true);
    expect(await refused(client, `INSERT INTO memory_notes (id, owner, path_hash, path, revision, size, seq, updated_at, updated_kind) VALUES ('note0000003', '${ORG}', 'hash-c', 'v1.x', 1, 3, nextval('memory_notes_seq'), 1, 'agent')`)).toBe(true);
    expect(await refused(client, "INSERT INTO memory_revisions (note, revision, content, size, sha256, created_at, kind, agent) VALUES ('note0000002', 2, 'v1.x', 3, 'x', 1, 'person', 'agent000001')")).toBe(true);
    expect(await refused(client, "INSERT INTO memory_stores (id, owner, name, slug, created_at, created_by) VALUES ('store000002', 'org_01MEMORY0000000', 'Other', 'handbook', 1, 'user_01A')")).toBe(true);
    for (const slug of ['-a', 'a-', 'A', 'a'.repeat(41), '']) expect(await refused(client, `INSERT INTO memory_stores (id, owner, name, slug, created_at, created_by) VALUES ('store000009', '${ORG}', 'Bad', '${slug}', 1, 'user_01A')`)).toBe(true);

    await client.query("DELETE FROM agents WHERE id = 'agent000001'");
    expect((await client.query('SELECT id FROM memory_notes')).rows).toEqual([{ id: 'note0000002' }]);
    expect((await client.query('SELECT agent FROM memory_revisions')).rows).toEqual([{ agent: 'agent000001' }]);
    expect((await client.query('SELECT 1 FROM memory_store_agents')).rows).toEqual([]);
    await client.query("DELETE FROM memory_stores WHERE id = 'store000001'");
    expect((await client.query('SELECT 1 FROM memory_notes UNION ALL SELECT 1 FROM memory_revisions')).rows).toEqual([]);
  } finally {
    await client.close();
    rmSync(before, { recursive: true, force: true });
    rmSync(after, { recursive: true, force: true });
  }
}, PGLITE_START_MS);
