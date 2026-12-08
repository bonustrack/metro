import { expect, test } from 'bun:test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { memoryKeys, openContent, openPath, pathHash, sealContent, sealPath } from '@metro-labs/connectors/memory-seal';
import * as schema from '../src/db/schema.ts';
import { PGLITE_START_MS } from './pglite-db.ts';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
const ORG = 'org_01MEMORY0000000';
const OTHER = 'org_01MEMORY0000001';
const KEYS = memoryKeys(Buffer.alloc(32, 7));

function through(dir: string, last: number): void {
  cpSync(DIR, dir, { recursive: true });
  const path = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((entry) => entry.idx <= last);
  writeFileSync(path, JSON.stringify(journal));
}

const refused = async (client: PGlite, query: string): Promise<boolean> => client.query(query).then(() => false, () => true);

async function seedNote(client: PGlite, owner: string, agent: string, note: string, path: string, text: string): Promise<void> {
  const ref = { owner, space: agent, note };
  await client.query("INSERT INTO memory_notes (id, owner, agent, path_hash, path, revision, size, seq, updated_at, updated_kind) VALUES ($1, $2, $3, $4, $5, 1, $6, nextval('memory_notes_seq'), 1, 'agent')", [
    note,
    owner,
    agent,
    pathHash(KEYS, owner, agent, path),
    sealPath(KEYS, ref, path),
    text.length,
  ]);
  await client.query("INSERT INTO memory_revisions (note, revision, content, size, sha256, created_at, kind, origin) VALUES ($1, 1, $2, $3, 'x', 1, 'agent', 'box')", [note, sealContent(KEYS, ref, 1, Buffer.from(text)), text.length]);
}

const OLD_INSERT = `INSERT INTO memory_notes (id, owner, agent, path_hash, path, revision, size, seq, updated_at, updated_kind) VALUES ('note0000009', '${ORG}', 'agent000001', 'hash-new', 'v1.x', 1, 3, nextval('memory_notes_seq'), 1, 'agent')`;

test('0049 makes one collection per agent of an organization, given to it, moves its notes there with the same seals, and the old code still inserts', async () => {
  const before = mkdtempSync(join(tmpdir(), 'metro-memory-48-'));
  const client = new PGlite();
  const db = drizzle(client, { schema });
  try {
    through(before, 48);
    await migrate(db, { migrationsFolder: before });
    for (const [id, slug] of [[ORG, 'memory'], [OTHER, 'other']]) await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, $2, 'now', 'now')", [id, slug]);
    await client.query("INSERT INTO agents (id, owner, kind, host, name, added_at, slug) VALUES ('agent000001', $1, 'box', 'tony.example', 'Tony', 'now', 'tony')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, name, added_at, slug) VALUES ('agent000002', $1, 'remote', NULL, NULL, 'now', NULL)", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, name, added_at, slug) VALUES ('agent000003', $1, 'box', 'eva.example', $2, 'now', 'handbook')", [ORG, `E${'v'.repeat(70)}`]);
    await client.query("INSERT INTO agents (id, owner, kind, host, name, added_at, slug) VALUES ('agent000004', $1, 'box', 'tony.other', 'Tony', 'now', 'tony')", [OTHER]);
    await client.query("INSERT INTO agents (id, owner, kind, host, name, added_at, slug) VALUES ('agent000005', '0xWALLET', 'box', 'old.example', 'Old', 'now', 'old')");
    await client.query("INSERT INTO memory_stores (id, owner, name, slug, created_at, created_by) VALUES ('store000001', $1, 'Handbook', 'handbook', 1, 'user_01A')", [ORG]);
    await client.query("INSERT INTO memory_store_agents (store, agent, created_at, created_by) VALUES ('store000001', 'agent000001', 1, 'user_01A')");
    await seedNote(client, ORG, 'agent000001', 'note0000001', 'MEMORY.md', 'index of Tony');
    await seedNote(client, ORG, 'agent000001', 'note0000002', 'people/less.md', 'Less writes in plain words');
    await client.query("INSERT INTO memory_notes (id, owner, store, path_hash, path, revision, size, seq, updated_at, updated_kind) VALUES ('note0000003', $1, 'store000001', 'hash-s', 'v1.x', 1, 3, nextval('memory_notes_seq'), 1, 'agent')", [ORG]);
    through(before, 49);
    await migrate(db, { migrationsFolder: before });

    const stores = (await client.query<{ id: string; owner: string; name: string; slug: string; created_by: string }>('SELECT id, owner, name, slug, created_by FROM memory_stores ORDER BY id')).rows;
    expect(stores.map(({ id, owner, name, slug, created_by }) => [id, owner, name, slug, created_by])).toEqual([
      ['agent000001', ORG, "Tony's memory", 'tony', 'metro'],
      ['agent000002', ORG, `Agent's memory`, stores[1]?.slug, 'metro'],
      ['agent000003', ORG, `E${'v'.repeat(54)}'s memory`, stores[2]?.slug, 'metro'],
      ['agent000004', OTHER, "Tony's memory", 'tony', 'metro'],
      ['store000001', ORG, 'Handbook', 'handbook', 'user_01A'],
    ]);
    expect(stores[1]?.slug).toMatch(/^agent-[0-9a-f]{8}$/);
    expect((await client.query("SELECT 1 FROM memory_stores WHERE id = 'agent000005'")).rows).toEqual([]);
    expect(stores[2]?.slug).toMatch(/^handbook-[0-9a-f]{4}$/);
    expect((await client.query('SELECT store, agent, policy FROM memory_store_agents ORDER BY store, agent')).rows).toEqual([
      { store: 'agent000001', agent: 'agent000001', policy: '{}' },
      { store: 'agent000002', agent: 'agent000002', policy: '{}' },
      { store: 'agent000003', agent: 'agent000003', policy: '{}' },
      { store: 'agent000004', agent: 'agent000004', policy: '{}' },
      { store: 'store000001', agent: 'agent000001', policy: '{}' },
    ]);

    const notes = (await client.query<{ id: string; agent: string | null; store: string; path: string; path_hash: string }>('SELECT id, agent, store, path, path_hash FROM memory_notes ORDER BY id')).rows;
    expect(notes.map(({ id, agent, store }) => [id, agent, store])).toEqual([
      ['note0000001', 'agent000001', 'agent000001'],
      ['note0000002', 'agent000001', 'agent000001'],
      ['note0000003', null, 'store000001'],
    ]);
    const tony = notes.filter((row) => row.store === 'agent000001');
    for (const row of tony) {
      const path = openPath(KEYS, { owner: ORG, space: row.store, note: row.id }, row.path);
      expect(pathHash(KEYS, ORG, row.store, path)).toBe(row.path_hash);
    }
    const sealed = (await client.query<{ content: string }>("SELECT content FROM memory_revisions WHERE note = 'note0000002'")).rows[0]?.content ?? '';
    expect(openContent(KEYS, { owner: ORG, space: 'agent000001', note: 'note0000002' }, 1, sealed).toString()).toBe('Less writes in plain words');

    await client.query(OLD_INSERT);
    expect((await client.query("SELECT agent, store FROM memory_notes WHERE id = 'note0000009'")).rows).toEqual([{ agent: 'agent000001', store: 'agent000001' }]);
    await client.query("INSERT INTO agents (id, owner, kind, host, name, added_at, slug) VALUES ('agent000006', $1, 'box', 'late.example', 'Late', 'now', 'late')", [ORG]);
    await client.query(OLD_INSERT.replace("'note0000009'", "'note0000008'").replace("'agent000001'", "'agent000006'").replace("'hash-new'", "'hash-late'"));
    const late = (await client.query<{ name: string; slug: string }>("SELECT name, slug FROM memory_stores WHERE id = 'agent000006'")).rows[0];
    expect(late?.name).toBe("Late's memory");
    expect(late?.slug).toMatch(/^agent-[0-9a-f]{8}-[0-9a-f]{4}$/);
    expect((await client.query("SELECT store, agent FROM memory_store_agents WHERE store = 'agent000006'")).rows).toEqual([{ store: 'agent000006', agent: 'agent000006' }]);
    expect((await client.query("SELECT agent, store FROM memory_notes WHERE id = 'note0000008'")).rows).toEqual([{ agent: 'agent000006', store: 'agent000006' }]);
    expect(await refused(client, "INSERT INTO memory_notes (id, owner, agent, store, path_hash, path, revision, size, seq, updated_at, updated_kind) VALUES ('note0000010', 'org_01MEMORY0000000', 'agent000001', 'store000001', 'hash-x', 'v1.x', 1, 3, nextval('memory_notes_seq'), 1, 'agent')")).toBe(true);
    expect(await refused(client, "INSERT INTO memory_notes (id, owner, path_hash, path, revision, size, seq, updated_at, updated_kind) VALUES ('note0000010', 'org_01MEMORY0000000', 'hash-x', 'v1.x', 1, 3, nextval('memory_notes_seq'), 1, 'agent')")).toBe(true);
    expect((await client.query("SELECT confdeltype FROM pg_constraint WHERE conrelid = 'memory_notes'::regclass AND conname = 'memory_notes_agent_fkey'")).rows).toEqual([{ confdeltype: 'n' }]);

    await client.query("DELETE FROM agents WHERE id = 'agent000001'");
    expect((await client.query("SELECT id, agent FROM memory_notes WHERE store = 'agent000001' ORDER BY id")).rows).toEqual([
      { id: 'note0000001', agent: null },
      { id: 'note0000002', agent: null },
      { id: 'note0000009', agent: null },
    ]);
    expect((await client.query("SELECT id FROM memory_stores WHERE id = 'agent000001'")).rows).toEqual([{ id: 'agent000001' }]);
    expect((await client.query("SELECT 1 FROM memory_store_agents WHERE agent = 'agent000001'")).rows).toEqual([]);
    await client.query("DELETE FROM memory_stores WHERE id = 'agent000001'");
    expect((await client.query("SELECT 1 FROM memory_notes WHERE store = 'agent000001'")).rows).toEqual([]);
  } finally {
    await client.close();
    rmSync(before, { recursive: true, force: true });
  }
}, PGLITE_START_MS);
