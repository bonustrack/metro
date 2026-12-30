import { expect, test } from 'bun:test';
import { emptyDb, PGLITE_START_MS, refused } from './pglite-db.ts';

const ORG = 'org_01ITEMBLOCKS000';
const MEMBER = 'om_01KB0000000000000000000000';

test('0083 keeps one block per member and item, naming one item, gone with the item or the member', async () => {
  const { client, migrateTo } = emptyDb();
  try {
    await migrateTo();
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'blocks', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO users (id, updated_at) VALUES ('user_01BLOCK', 'now')");
    await client.query("INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES ($1, $2, 'user_01BLOCK', 'member', 1, 1)", [MEMBER, ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, name, added_at) VALUES ('remote00001', $1, 'remote', 'Desk', 'now')", [ORG]);
    const insert = (id: string, columns: string, values: string, member = MEMBER): Promise<boolean> => refused(client, `INSERT INTO item_blocks (id, owner, member, created_at${columns}) VALUES ('${id}', '${ORG}', '${member}', 1${values})`);
    expect(await insert('block000001', ', agent', ", 'remote00001'")).toBe(false);
    expect(await insert('block000002', ', gateway', ', true')).toBe(false);
    expect(await insert('block000003', ', agent', ", 'remote00001'")).toBe(true);
    expect(await insert('block000004', ', gateway', ', true')).toBe(true);
    expect(await insert('block000005', '', '')).toBe(true);
    expect(await insert('block000006', ', agent, gateway', ", 'remote00001', true")).toBe(true);
    expect(await insert('block000007', ', gateway', ', true', 'om_nobody')).toBe(true);
    await client.query("DELETE FROM agents WHERE id = 'remote00001'");
    expect((await client.query('SELECT id FROM item_blocks')).rows).toEqual([{ id: 'block000002' }]);
    await client.query('DELETE FROM memberships WHERE id = $1', [MEMBER]);
    expect((await client.query('SELECT id FROM item_blocks')).rows).toEqual([]);
  } finally {
    await client.close();
  }
}, PGLITE_START_MS);
