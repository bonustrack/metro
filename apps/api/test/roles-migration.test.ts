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
const ORG = 'org_01ROLES0000000';
const EMPTY = 'org_01ROLES0000001';

function through(dir: string, last: number): void {
  cpSync(DIR, dir, { recursive: true });
  const path = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { idx: number }[] };
  journal.entries = journal.entries.filter((entry) => entry.idx <= last);
  writeFileSync(path, JSON.stringify(journal));
}

const refused = async (client: PGlite, query: string): Promise<boolean> => client.query(query).then(() => false, () => true);

test('0051 gives every organization Everyone, allowed every existing connector, skill, collection and the gateway', async () => {
  const before = mkdtempSync(join(tmpdir(), 'metro-roles-50-'));
  const client = new PGlite();
  const db = drizzle(client, { schema });
  try {
    through(before, 50);
    await migrate(db, { migrationsFolder: before });
    for (const [id, slug] of [[ORG, 'roles'], [EMPTY, 'empty']]) await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, $2, 'now', 'now')", [id, slug]);
    await client.query("INSERT INTO connectors (id, owner, name, url, auth, created_by, created_at, updated_at) VALUES ('conn0000001', $1, 'Notion', 'https://mcp.notion.com/mcp', 'header', 'user_01A', 1, 1)", [ORG]);
    await client.query("INSERT INTO connectors (id, owner, name, url, auth, created_by, created_at, updated_at) VALUES ('conn0000002', '0xWALLET', 'Old', 'https://old.example/mcp', 'header', 'user_01A', 1, 1)");
    await client.query("INSERT INTO skills (id, owner, name, description, origin, revision, created_by, created_at, updated_at) VALUES ('skill000001', $1, 'report', 'Weekly report', 'page', 1, 'user_01A', 1, 1)", [ORG]);
    await client.query("INSERT INTO memory_stores (id, owner, name, slug, created_at, created_by) VALUES ('store000001', $1, 'Handbook', 'handbook', 1, 'user_01A')", [ORG]);
    await migrate(db, { migrationsFolder: DIR });

    const roles = (await client.query<{ id: string; owner: string; name: string; builtin: string }>('SELECT id, owner, name, builtin FROM roles ORDER BY owner')).rows;
    expect(roles.map((role) => [role.owner, role.name, role.builtin])).toEqual([[ORG, 'Everyone', 'everyone'], [EMPTY, 'Everyone', 'everyone']]);
    for (const role of roles) expect(role.id).toMatch(/^role_[0-9A-HJKMNP-TV-Z]{26}$/);
    const everyone = roles.find((role) => role.owner === ORG)?.id ?? '';
    const grants = (await client.query<{ owner: string; item: string; role: string; policy: string | null }>(
      "SELECT owner, coalesce(connector, skill, store, CASE WHEN gateway THEN 'gateway' END) AS item, role, policy FROM item_grants ORDER BY owner, item",
    )).rows;
    expect(grants).toEqual([
      { owner: ORG, item: 'conn0000001', role: everyone, policy: '{}' },
      { owner: ORG, item: 'gateway', role: everyone, policy: null },
      { owner: ORG, item: 'skill000001', role: everyone, policy: null },
      { owner: ORG, item: 'store000001', role: everyone, policy: '{}' },
      { owner: EMPTY, item: 'gateway', role: roles.find((role) => role.owner === EMPTY)?.id ?? '', policy: null },
    ]);
    expect(await refused(client, `INSERT INTO roles (id, owner, name, builtin, created_at, updated_at) VALUES ('role_X', '${ORG}', 'All', 'everyone', 1, 1)`)).toBe(true);
    expect(await refused(client, `INSERT INTO roles (id, owner, name, created_at, updated_at) VALUES ('role_Y', '${ORG}', 'EVERYONE', 1, 1)`)).toBe(true);
    expect(await refused(client, `INSERT INTO item_grants (id, owner, connector, skill, role, created_at) VALUES ('grant000001', '${ORG}', 'conn0000001', 'skill000001', '${everyone}', 1)`)).toBe(true);
    expect(await refused(client, `INSERT INTO item_grants (id, owner, gateway, created_at) VALUES ('grant000002', '${ORG}', true, 1)`)).toBe(true);
    expect(await refused(client, `INSERT INTO item_grants (id, owner, gateway, role, created_at) VALUES ('grant000003', '${ORG}', true, '${everyone}', 1)`)).toBe(true);
    await client.query("DELETE FROM connectors WHERE id = 'conn0000001'");
    expect((await client.query("SELECT 1 FROM item_grants WHERE connector = 'conn0000001'")).rows).toEqual([]);
    await client.query('DELETE FROM organizations WHERE id = $1', [ORG]);
    expect((await client.query('SELECT 1 FROM roles WHERE owner = $1 UNION ALL SELECT 1 FROM item_grants WHERE owner = $1', [ORG])).rows).toEqual([]);
  } finally {
    await client.close();
    rmSync(before, { recursive: true, force: true });
  }
}, PGLITE_START_MS);
