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
const ORG = 'org_01PEOPLE0000000';
const AGENT = 'agent000001';
const USER = 'user_01PEOPLE';
const SEAT = 'om_00000000000000000000000001';
const CHALLENGE = 'a'.repeat(43);

function through(dir: string, last: number): void {
  cpSync(DIR, dir, { recursive: true });
  const path = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((entry) => entry.idx <= last);
  writeFileSync(path, JSON.stringify(journal));
}

const refused = async (client: PGlite, query: string, params: unknown[] = []): Promise<boolean> => client.query(query, params).then(() => false, () => true);

const approval = (id: string, who: string, state = 'pending'): string =>
  `INSERT INTO mcp_approvals (id, owner, ${who}, connector, tool, args_digest, preview, state, requested_at) VALUES ('${id}', '${ORG}', ${who === 'agent' ? `'${AGENT}'` : who === 'user_id' ? `'${USER}'` : `'${AGENT}', '${USER}'`}, 'conn0000001', 'search', 'digest', '{}', '${state}', 1)`;

const grant = (id: string, columns: string, values: string): string =>
  `INSERT INTO oauth_grants (id, client_id, client_name, redirect_uri, code_challenge, created_at, expires_at${columns}) VALUES ('${id}', 'client', 'Cursor', 'https://cursor.com/cb', '${CHALLENGE}', 1, 2${values})`;

test('0052 lets the logs and approvals name a person instead of an agent, and adds member keys', async () => {
  const before = mkdtempSync(join(tmpdir(), 'metro-people-51-'));
  const client = new PGlite();
  const db = drizzle(client, { schema });
  try {
    through(before, 51);
    await migrate(db, { migrationsFolder: before });
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'people', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, name, added_at, slug) VALUES ($1, $2, 'box', 'tony.example', 'Tony', 'now', 'tony')", [AGENT, ORG]);
    await client.query('INSERT INTO users (id, updated_at) VALUES ($1, 1)', [USER]);
    await client.query("INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES ($1, $2, $3, 'member', 1, 1)", [SEAT, ORG, USER]);
    await client.query(approval('bcdfg', 'agent'));
    await client.query("INSERT INTO mcp_calls (id, owner, agent, agent_name, connector, connector_key, connector_name, tool, outcome, ms, at) VALUES ('call0000001', $1, $2, 'Tony', 'conn0000001', 'tracker', 'Tracker', 'search', 'ok', 12, 1)", [ORG, AGENT]);
    await client.query(grant('grant000001', ', owner, agent, created_by, code_hash', `, '${ORG}', '${AGENT}', '${USER}', 'hash1'`));
    await migrate(db, { migrationsFolder: DIR });

    expect(await refused(client, approval('hjkmn', 'user_id'))).toBe(false);
    expect(await refused(client, approval('pqrst', 'both'))).toBe(true);
    expect(await refused(client, "INSERT INTO mcp_approvals (id, owner, connector, tool, args_digest, preview, state, requested_at) VALUES ('vwxyz', $1, 'conn0000001', 'search', 'digest', '{}', 'pending', 1)", [ORG])).toBe(true);
    expect(await refused(client, approval('bcdfh', 'agent'))).toBe(true);
    expect(await refused(client, approval('bcdfj', 'user_id'))).toBe(true);
    expect(await refused(client, "INSERT INTO mcp_calls (id, owner, user_id, agent_name, connector, connector_key, connector_name, tool, outcome, ms, at) VALUES ('call0000002', $1, $2, 'Less', 'conn0000001', 'tracker', 'Tracker', 'search', 'ok', 12, 1)", [ORG, USER])).toBe(false);
    expect(await refused(client, "INSERT INTO mcp_calls (id, owner, agent_name, connector, connector_key, connector_name, tool, outcome, ms, at) VALUES ('call0000003', $1, 'None', 'conn0000001', 'tracker', 'Tracker', 'search', 'ok', 12, 1)", [ORG])).toBe(true);
    expect(await refused(client, "INSERT INTO push_outbox (id, owner, user_id, approval, title, body, url, created_at, next_at) VALUES ('push0000001', $1, $2, 'hjkmn', 'Approval', 'Search on Tracker', 'https://metro.box/', 1, 1)", [ORG, USER])).toBe(false);
    expect(await refused(client, "INSERT INTO push_outbox (id, owner, approval, title, body, url, created_at, next_at) VALUES ('push0000002', $1, 'hjkmn', 'Approval', 'Search', 'https://metro.box/', 1, 1)", [ORG])).toBe(true);

    expect(await refused(client, grant('grant000002', ', owner, membership, created_by, code_hash', `, '${ORG}', '${SEAT}', '${USER}', 'hash2'`))).toBe(false);
    expect(await refused(client, grant('grant000003', ', owner, agent, membership, created_by, code_hash', `, '${ORG}', '${AGENT}', '${SEAT}', '${USER}', 'hash3'`))).toBe(true);
    expect(await refused(client, grant('grant000004', ', owner, created_by, code_hash', `, '${ORG}', '${USER}', 'hash4'`))).toBe(true);
    expect(await refused(client, grant('grant000005', '', ''))).toBe(false);

    await client.query("INSERT INTO member_tokens (id, owner, membership, label, token_hash, scopes, created_at) VALUES ('mtok0000001', $1, $2, 'Laptop', 'hash-a', '{connectors,gateway,memory}', 1)", [ORG, SEAT]);
    expect(await refused(client, "INSERT INTO member_tokens (id, owner, membership, label, token_hash, scopes, created_at) VALUES ('mtok0000002', $1, $2, 'Laptop', 'hash-a', '{connectors}', 1)", [ORG, SEAT])).toBe(true);
    expect(await refused(client, "INSERT INTO member_tokens (id, owner, membership, label, token_hash, scopes, created_at) VALUES ('mtok0000003', $1, $2, 'Laptop', 'hash-b', '{admin}', 1)", [ORG, SEAT])).toBe(true);
    expect(await refused(client, "INSERT INTO member_tokens (id, owner, membership, label, token_hash, created_at) VALUES ('mtok0000004', $1, $2, '', 'hash-c', 1)", [ORG, SEAT])).toBe(true);
    await client.query('DELETE FROM memberships WHERE id = $1', [SEAT]);
    expect((await client.query('SELECT 1 FROM member_tokens UNION ALL SELECT 1 FROM oauth_grants WHERE membership IS NOT NULL')).rows).toEqual([]);
  } finally {
    await client.close();
    rmSync(before, { recursive: true, force: true });
  }
}, PGLITE_START_MS);
