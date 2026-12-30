import { expect, test } from 'bun:test';
import { emptyDb, PGLITE_START_MS, refused } from './pglite-db.ts';

const ORG = 'org_01AGENTGRANTS00';
const EVERYONE = 'role_01AGENTGRANTS000000000000';

test('0082 allows every existing agent for Everyone, keeps the other grants, and a grant still names one item', async () => {
  const { client, migrateTo } = emptyDb();
  try {
    await migrateTo(81);
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'grants', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO roles (id, owner, name, builtin, created_at, updated_at) VALUES ($1, $2, 'Everyone', 'everyone', 1, 1)", [EVERYONE, ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, added_at) VALUES ('box00000001', $1, 'box', 'a.example.com', 'now'), ('wallet00001', '0xWALLET', 'box', 'b.example.com', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, name, added_at) VALUES ('remote00001', $1, 'remote', 'Desk', 'now')", [ORG]);
    await client.query("INSERT INTO item_grants (id, owner, machine, role, created_at) VALUES ('grantmach01', $1, 'box00000001', $2, 1)", [ORG, EVERYONE]);
    await migrateTo();

    const grants = (await client.query("SELECT agent, machine, role, policy FROM item_grants ORDER BY agent NULLS LAST")).rows;
    expect(grants).toEqual([
      { agent: 'box00000001', machine: null, role: EVERYONE, policy: null },
      { agent: 'remote00001', machine: null, role: EVERYONE, policy: null },
      { agent: null, machine: 'box00000001', role: EVERYONE, policy: null },
    ]);
    const insert = (id: string, columns: string, values: string): Promise<boolean> => refused(client, `INSERT INTO item_grants (id, owner, role, created_at${columns}) VALUES ('${id}', '${ORG}', '${EVERYONE}', 1${values})`);
    expect(await insert('grantdup001', ', agent', ", 'box00000001'")).toBe(true);
    expect(await insert('granttwo001', ', agent, machine', ", 'remote00001', 'box00000001'")).toBe(true);
    expect(await insert('grantgone01', ', agent', ", 'box00000009'")).toBe(true);
    await client.query("DELETE FROM agents WHERE id = 'box00000001'");
    expect((await client.query('SELECT agent FROM item_grants')).rows).toEqual([{ agent: 'remote00001' }]);
  } finally {
    await client.close();
  }
}, PGLITE_START_MS);
