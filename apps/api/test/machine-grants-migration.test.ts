import { expect, test } from 'bun:test';
import type { PGlite } from '@electric-sql/pglite';
import { emptyDb, PGLITE_START_MS } from './pglite-db.ts';

const ORG = 'org_01MACHINES0000';
const EVERYONE = 'role_01MACHINES000000000000000';

const refused = async (client: PGlite, query: string): Promise<boolean> => client.query(query).then(() => false, () => true);

test('0061 allows every existing server for Everyone, keeps the other grants, and a grant names one item', async () => {
  const { client, migrateTo } = emptyDb();
  try {
    await migrateTo(60);
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'machines', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO roles (id, owner, name, builtin, created_at, updated_at) VALUES ($1, $2, 'Everyone', 'everyone', 1, 1)", [EVERYONE, ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, added_at) VALUES ('box00000001', $1, 'box', 'metro-aaaaaa.tail0000.ts.net', 'now'), ('box00000002', $1, 'box', 'metro-bbbbbb.tail0000.ts.net', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, name, added_at) VALUES ('remote00001', $1, 'remote', 'Desk', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, added_at) VALUES ('wallet00001', '0xWALLET', 'box', 'metro-cccccc.tail0000.ts.net', 'now')");
    await client.query("INSERT INTO item_grants (id, owner, gateway, role, created_at) VALUES ('grantgw0001', $1, true, $2, 1)", [ORG, EVERYONE]);
    await migrateTo();

    const grants = (await client.query<{ item: string; role: string; policy: string | null }>("SELECT coalesce(machine, CASE WHEN gateway THEN 'gateway' END) AS item, role, policy FROM item_grants ORDER BY item")).rows;
    expect(grants).toEqual([
      { item: 'box00000001', role: EVERYONE, policy: null },
      { item: 'box00000002', role: EVERYONE, policy: null },
      { item: 'gateway', role: EVERYONE, policy: null },
    ]);
    expect(await refused(client, `INSERT INTO item_grants (id, owner, machine, role, created_at) VALUES ('grantdup001', '${ORG}', 'box00000001', '${EVERYONE}', 1)`)).toBe(true);
    expect(await refused(client, `INSERT INTO item_grants (id, owner, machine, gateway, role, created_at) VALUES ('granttwo001', '${ORG}', 'box00000002', true, '${EVERYONE}', 1)`)).toBe(true);
    expect(await refused(client, `INSERT INTO item_grants (id, owner, role, created_at) VALUES ('grantnone01', '${ORG}', '${EVERYONE}', 1)`)).toBe(true);
    expect(await refused(client, `INSERT INTO item_grants (id, owner, machine, role, created_at) VALUES ('grantgone01', '${ORG}', 'box00000009', '${EVERYONE}', 1)`)).toBe(true);
    await client.query("DELETE FROM agents WHERE id = 'box00000001'");
    expect((await client.query("SELECT 1 FROM item_grants WHERE machine = 'box00000001'")).rows).toEqual([]);
    expect((await client.query("SELECT 1 FROM item_grants WHERE machine = 'box00000002'")).rows).toHaveLength(1);
  } finally {
    await client.close();
  }
}, PGLITE_START_MS);
