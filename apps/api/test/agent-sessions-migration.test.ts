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
const ORG = 'org_01SESSIONS000000';
const AGENT = 'agent000001';
const OTHER = 'agent000002';
const CHAT = 'chat0000001';
const MAIN = 'sess0000001';
const WORKER = 'sess0000002';
const MEGA = 1_048_576;

function through(dir: string, last: number): void {
  cpSync(DIR, dir, { recursive: true });
  const path = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((entry) => entry.idx <= last);
  writeFileSync(path, JSON.stringify(journal));
}

const refused = async (client: PGlite, query: string, params: unknown[] = []): Promise<boolean> => client.query(query, params).then(() => false, () => true);

const SESSION = `INSERT INTO agent_sessions (id, owner, agent, session, kind, chat, parent, path, size, compact_at, created_at, updated_at, deleted_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, 1, $11)`;

const session = (client: PGlite, values: { id: string; agent?: string; kind: string; parent?: string | null; path: string; size?: number; compact?: number | null; deleted?: number | null; chat?: string | null }) =>
  client.query(SESSION, [values.id, ORG, values.agent ?? AGENT, 'b1f0c2d4-0000-4000-8000-000000000001', values.kind, values.chat ?? null, values.parent ?? null, values.path, values.size ?? 0, values.compact ?? null, values.deleted ?? null]);

const chunk = (client: PGlite, id: string, seq: number, bytes: number) =>
  client.query('INSERT INTO session_chunks (session, seq, start, bytes, sha256, body, at) VALUES ($1, $2, $3, $4, $5, $6, 1)', [id, seq, seq * MEGA, bytes, 'hash', 'v1.sealed']);

const count = async (client: PGlite, table: string): Promise<number> => Number((await client.query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`)).rows[0]?.n);

test('0056 keeps sessions, their chunks and the runner ledger, and a chat names its session', async () => {
  const before = mkdtempSync(join(tmpdir(), 'metro-sessions-55-'));
  const client = new PGlite();
  const db = drizzle(client, { schema });
  try {
    through(before, 55);
    await migrate(db, { migrationsFolder: before });
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'sessions', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, name, added_at, slug) VALUES ($1, $2, 'box', 'tony.example', 'Tony', 'now', 'tony')", [AGENT, ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, name, added_at, slug) VALUES ($1, $2, 'box', 'andy.example', 'Andy', 'now', 'andy')", [OTHER, ORG]);
    await client.query("INSERT INTO chats (id, owner, agent, created_by, title, created_at, updated_at) VALUES ($1, $2, $3, 'user_01A', 'v1.title', 1, 1)", [CHAT, ORG, AGENT]);
    await migrate(db, { migrationsFolder: DIR });

    expect((await client.query('SELECT session FROM chats WHERE id = $1', [CHAT])).rows).toEqual([{ session: null }]);
    await client.query("UPDATE chats SET session = 'b1f0c2d4-0000-4000-8000-000000000001' WHERE id = $1", [CHAT]);

    await session(client, { id: MAIN, kind: 'main', path: 'b1f0c2d4.jsonl', size: MEGA + 10, compact: 400 });
    await session(client, { id: WORKER, kind: 'worker', parent: MAIN, path: 'b1f0c2d4/subagents/agent-a1.jsonl', size: 10 });
    await session(client, { id: 'sess0000003', kind: 'file', parent: MAIN, path: 'b1f0c2d4/tool-results/r1.txt', size: 5 });
    await session(client, { id: 'sess0000004', kind: 'chat', chat: CHAT, path: 'c2.jsonl', size: 0, deleted: 9 });
    await session(client, { id: 'sess0000005', agent: OTHER, kind: 'main', path: 'b1f0c2d4.jsonl' });
    await chunk(client, MAIN, 0, MEGA);
    await chunk(client, MAIN, 1, 10);
    await chunk(client, WORKER, 0, 10);

    expect(await refused(client, SESSION, ['sess0000009', ORG, AGENT, 's', 'other', null, null, 'b1f0c2d4.jsonl', 0, null, null])).toBe(true);
    expect(await refused(client, SESSION, ['sess0000009', ORG, AGENT, 's', 'agent', null, null, 'x.jsonl', 0, null, null])).toBe(true);
    expect(await refused(client, SESSION, ['sess0000009', ORG, AGENT, 's', 'worker', null, null, 'x/subagents/a.jsonl', 0, null, null])).toBe(true);
    expect(await refused(client, SESSION, ['sess0000009', ORG, AGENT, 's', 'main', null, MAIN, 'y.jsonl', 0, null, null])).toBe(true);
    expect(await refused(client, SESSION, ['sess0000009', ORG, AGENT, 's', 'main', null, null, 'y.jsonl', 5, null, 9])).toBe(true);
    expect(await refused(client, SESSION, ['sess0000009', ORG, AGENT, 's', 'main', null, null, 'y.jsonl', 5, 5, null])).toBe(true);
    expect(await refused(client, SESSION, ['sess0000009', ORG, AGENT, 's', 'main', null, null, 'y.jsonl', -1, null, null])).toBe(true);
    expect(await refused(client, 'INSERT INTO session_chunks (session, seq, start, bytes, sha256, body, at) VALUES ($1, 2, 0, $2, $3, $4, 1)', [MAIN, MEGA + 1, 'hash', 'v1.sealed'])).toBe(true);
    expect(await refused(client, 'INSERT INTO session_chunks (session, seq, start, bytes, sha256, body, at) VALUES ($1, 2, 0, 0, $2, $3, 1)', [MAIN, 'hash', 'v1.sealed'])).toBe(true);
    expect(await refused(client, 'INSERT INTO session_chunks (session, seq, start, bytes, sha256, body, at) VALUES ($1, 0, 0, 1, $2, $3, 1)', [MAIN, 'hash', 'v1.sealed'])).toBe(true);
    expect(await refused(client, 'INSERT INTO session_chunks (session, seq, start, bytes, sha256, body, at) VALUES ($1, -1, 0, 1, $2, $3, 1)', [MAIN, 'hash', 'v1.sealed'])).toBe(true);
    expect(await refused(client, 'INSERT INTO session_chunks (session, seq, start, bytes, sha256, body, at) VALUES ($1, 3, -1, 1, $2, $3, 1)', [MAIN, 'hash', 'v1.sealed'])).toBe(true);
    expect(await refused(client, 'INSERT INTO session_chunks (session, seq, start, bytes, sha256, body, at) VALUES ($1, 0, 0, 1, $2, $3, 1)', ['nosuchrow01', 'hash', 'v1.sealed'])).toBe(true);

    await client.query("INSERT INTO agent_ledgers (agent, owner, ledger, updated_at) VALUES ($1, $2, 'v1.ledger', 1)", [AGENT, ORG]);
    expect(await refused(client, "INSERT INTO agent_ledgers (agent, owner, ledger, updated_at) VALUES ($1, $2, 'v1.ledger', 2)", [AGENT, ORG])).toBe(true);

    await client.query('DELETE FROM agent_sessions WHERE id = $1', [MAIN]);
    expect((await client.query('SELECT id FROM agent_sessions ORDER BY id')).rows).toEqual([{ id: 'sess0000004' }, { id: 'sess0000005' }]);
    expect(await count(client, 'session_chunks')).toBe(0);

    await session(client, { id: MAIN, kind: 'main', path: 'b1f0c2d4.jsonl', size: 10 });
    await chunk(client, MAIN, 0, 10);
    await client.query('DELETE FROM agents WHERE id = $1', [AGENT]);
    expect((await client.query('SELECT id FROM agent_sessions')).rows).toEqual([{ id: 'sess0000005' }]);
    expect(await count(client, 'session_chunks')).toBe(0);
    expect(await count(client, 'agent_ledgers')).toBe(0);

    await client.query('DELETE FROM organizations WHERE id = $1', [ORG]);
    expect(await count(client, 'agent_sessions')).toBe(0);
  } finally {
    await client.close();
    rmSync(before, { recursive: true, force: true });
  }
}, PGLITE_START_MS);
