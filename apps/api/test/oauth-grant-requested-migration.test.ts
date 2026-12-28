import { expect, test } from 'bun:test';
import { emptyDb, PGLITE_START_MS, refused } from './pglite-db.ts';

const ORG = 'org_01REQUESTED000';
const AGENT = 'agent000001';
const CHALLENGE = 'a'.repeat(43);

const grant = (id: string, columns = '', values = ''): string =>
  `INSERT INTO oauth_grants (id, client_id, client_name, redirect_uri, code_challenge, created_at, expires_at${columns}) VALUES ('${id}', 'client', 'Heartbeat', 'heartbeat:///metro', '${CHALLENGE}', 1, 2${values})`;

const approved = (id: string, scopes: string | null, requested: string | null): string =>
  grant(id, ', owner, agent, created_by, code_hash, scopes, requested', `, '${ORG}', '${AGENT}', 'user_01REQUESTED', 'hash-${id}', ${scopes === null ? 'NULL' : `'${scopes}'`}, ${requested === null ? 'NULL' : `'${requested}'`}`);

test('0079 keeps what an app asked for, and a sign-in for AI models can never get another scope', async () => {
  const { client, migrateTo } = emptyDb();
  try {
    await migrateTo(78);
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'requested', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, name, added_at, slug) VALUES ($1, $2, 'box', 'tony.example', 'Tony', 'now', 'tony')", [AGENT, ORG]);
    await client.query(grant('grant000001'));
    await client.query(grant('grant000002', ', owner, agent, created_by, code_hash, scopes', `, '${ORG}', '${AGENT}', 'user_01REQUESTED', 'hash1', '{connectors,memory}'`));
    await migrateTo();
    expect((await client.query('SELECT id, requested FROM oauth_grants ORDER BY id')).rows).toEqual([{ id: 'grant000001', requested: null }, { id: 'grant000002', requested: null }]);

    for (const [i, scopes] of ([null, '{connectors}', '{connectors,memory}'] as const).entries()) expect(await refused(client, approved(`legacy0000${String(i)}`, scopes, null))).toBe(false);
    for (const scopes of ['{}', '{gateway}', '{connectors,gateway}']) expect(await refused(client, approved('legacy00009', scopes, null))).toBe(true);

    expect(await refused(client, grant('models00001', ', requested', ", '{gateway}'"))).toBe(false);
    for (const requested of ['{}', '{connectors}', '{gateway,memory}']) expect(await refused(client, grant('models00002', ', requested', `, '${requested}'`))).toBe(true);
    expect(await refused(client, approved('models00003', '{gateway}', '{gateway}'))).toBe(false);
    for (const scopes of [null, '{}', '{connectors}', '{connectors,memory}', '{gateway,connectors}']) expect(await refused(client, approved('models00004', scopes, '{gateway}'))).toBe(true);
  } finally {
    await client.close();
  }
}, PGLITE_START_MS);
