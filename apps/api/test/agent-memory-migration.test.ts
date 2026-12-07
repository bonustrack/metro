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

const note = (id: string, hash: string, extra = ''): string =>
  `INSERT INTO memory_notes (id, owner, agent, path_hash, path, revision, size, seq, updated_at, updated_kind${extra === '' ? '' : ', updated_by'}) VALUES ('${id}', '${ORG}', 'agent000001', '${hash}', 'v1.x', 1, 3, nextval('memory_notes_seq'), 1, ${extra === '' ? "'agent'" : `'person', '${extra}'`})`;

test('0042 adds the memory tables: one note per path and agent, every version kept, rows that go with their agent', async () => {
  const before = mkdtempSync(join(tmpdir(), 'metro-memory-41-'));
  const after = mkdtempSync(join(tmpdir(), 'metro-memory-42-'));
  const client = new PGlite();
  const db = drizzle(client, { schema });
  try {
    through(before, 41);
    through(after, 42);
    await migrate(db, { migrationsFolder: before });
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'memory', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, added_at, slug) VALUES ('agent000001', $1, 'box', 'box.example', 'now', 'box')", [ORG]);
    await migrate(db, { migrationsFolder: after });

    await client.query(note('note0000001', 'hash-a'));
    await client.query(note('note0000002', 'hash-b', 'user_01A'));
    await client.query(`INSERT INTO memory_revisions (note, revision, content, size, sha256, created_at, kind) VALUES ('note0000001', 1, 'v1.x', 3, '${'a'.repeat(64)}', 1, 'agent')`);
    await client.query("INSERT INTO memory_revisions (note, revision, content, size, sha256, deleted, created_at, kind) VALUES ('note0000001', 2, NULL, 0, NULL, true, 2, 'routine')");
    await client.query("INSERT INTO memory_imports (agent, owner, answer, imported, refused, created_at) VALUES ('agent000001', $1, 'v1.x', 2, 0, 1)", [ORG]);

    expect(await refused(client, note('note0000003', 'hash-a'))).toBe(true);
    expect(await refused(client, note('note0000003', 'hash-c', 'user_01A').replace("'person'", "'agent'"))).toBe(true);
    expect(await refused(client, note('note0000003', 'hash-c').replace("'agent'", "'robot'"))).toBe(true);
    expect(await refused(client, "UPDATE memory_notes SET deleted = true WHERE id = 'note0000001'")).toBe(true);
    expect(await refused(client, "INSERT INTO memory_revisions (note, revision, content, size, sha256, created_at, kind) VALUES ('note0000001', 1, 'v1.x', 3, 'x', 1, 'agent')")).toBe(true);
    expect(await refused(client, "INSERT INTO memory_revisions (note, revision, content, size, sha256, deleted, created_at, kind) VALUES ('note0000001', 3, 'v1.x', 3, 'x', true, 1, 'agent')")).toBe(true);
    expect(await refused(client, "INSERT INTO memory_imports (agent, owner, answer, imported, refused, created_at) VALUES ('agent000001', 'org_01MEMORY0000000', 'v1.x', 0, 0, 2)")).toBe(true);
    const seqs = (await client.query<{ seq: string }>('SELECT seq FROM memory_notes ORDER BY seq')).rows.map((row) => Number(row.seq));
    expect(seqs[1]).toBeGreaterThan(seqs[0] ?? 0);

    await client.query("DELETE FROM agents WHERE id = 'agent000001'");
    expect((await client.query('SELECT 1 FROM memory_notes UNION ALL SELECT 1 FROM memory_revisions UNION ALL SELECT 1 FROM memory_imports')).rows).toEqual([]);
  } finally {
    await client.close();
    rmSync(before, { recursive: true, force: true });
    rmSync(after, { recursive: true, force: true });
  }
}, PGLITE_START_MS);

test('0046 records who wrote each version, counts reads and allows the memory scope, leaving every older row as it was', async () => {
  const before = mkdtempSync(join(tmpdir(), 'metro-memory-45-'));
  const client = new PGlite();
  const db = drizzle(client, { schema });
  try {
    through(before, 45);
    await migrate(db, { migrationsFolder: before });
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'memory', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, added_at, slug) VALUES ('agent000001', $1, 'box', 'box.example', 'now', 'box')", [ORG]);
    await client.query(note('note0000001', 'hash-a'));
    await client.query(`INSERT INTO memory_revisions (note, revision, content, size, sha256, created_at, kind) VALUES ('note0000001', 1, 'v1.x', 3, '${'a'.repeat(64)}', 1, 'agent')`);
    await client.query(`INSERT INTO memory_revisions (note, revision, content, size, sha256, created_at, created_by, kind) VALUES ('note0000001', 2, 'v1.x', 3, '${'b'.repeat(64)}', 2, 'user_01A', 'person')`);
    const token = "INSERT INTO agent_tokens (id, owner, agent, label, token_hash, created_by, created_at, scopes) VALUES ($1, $2, 'agent000001', 'Laptop', $3, 'user_01A', 1, $4)";
    await client.query(token, ['tok00000001', ORG, '1'.repeat(43), '{connectors}']);
    await client.query(token, ['tok00000002', ORG, '2'.repeat(43), '{connectors,gateway}']);
    expect(await client.query(token, ['tok00000003', ORG, '3'.repeat(43), '{memory}']).then(() => false, () => true)).toBe(true);
    await migrate(db, { migrationsFolder: DIR });

    expect((await client.query('SELECT revision, origin, token, thread FROM memory_revisions ORDER BY revision')).rows).toEqual([
      { revision: 1, origin: null, token: null, thread: null },
      { revision: 2, origin: null, token: null, thread: null },
    ]);
    expect((await client.query('SELECT id, scopes FROM agent_tokens ORDER BY id')).rows).toEqual([
      { id: 'tok00000001', scopes: ['connectors'] },
      { id: 'tok00000002', scopes: ['connectors', 'gateway'] },
    ]);
    await client.query(token, ['tok00000003', ORG, '3'.repeat(43), '{memory}']);
    await client.query("UPDATE agent_tokens SET scopes = '{connectors,gateway,memory}' WHERE id = 'tok00000002'");
    expect(await refused(client, "UPDATE agent_tokens SET scopes = '{notes}' WHERE id = 'tok00000001'")).toBe(true);
    expect(await refused(client, "UPDATE agent_tokens SET scopes = '{}' WHERE id = 'tok00000001'")).toBe(true);

    await client.query("INSERT INTO memory_reads (owner, agent, note, day, reads, last_at) VALUES ($1, 'agent000001', 'note0000001', '2026-12-06', 2, 1)", [ORG]);
    expect(await refused(client, "INSERT INTO memory_reads (owner, agent, note, day, reads, last_at) VALUES ('org_01MEMORY0000000', 'agent000001', 'note0000001', '2026-12-06', 1, 1)")).toBe(true);
    await client.query("DELETE FROM agents WHERE id = 'agent000001'");
    expect((await client.query('SELECT 1 FROM memory_reads')).rows).toEqual([]);
  } finally {
    await client.close();
    rmSync(before, { recursive: true, force: true });
  }
}, PGLITE_START_MS);
