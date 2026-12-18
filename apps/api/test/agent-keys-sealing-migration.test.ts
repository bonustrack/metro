import { expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rawPublicKey } from '@metro-labs/http/agent-signature';
import { agentKeyStore } from '@metro-labs/connectors/db/agent-keys';
import { enrollLegacyAgent, newEnrolledAgent } from './connector-agent-fixture.ts';
import { addAgent, emptyDb, MIGRATIONS, PGLITE_START_MS } from './pglite-db.ts';
import { TEST_OWNER } from './identity-helper.ts';

const TAG = '0012_agent_keys_sealing_nullable';
const DROP_TAG = '0013_drop_agent_keys_sealing';

test('0012 is journaled after 0011 and only lets agent_keys.sealing_key be empty, without dropping it', () => {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; when: number; tag: string }[] };
  const eleven = journal.entries.find((entry) => entry.idx === 11);
  const twelve = journal.entries.find((entry) => entry.idx === 12);
  expect(twelve).toMatchObject({ tag: TAG });
  expect(twelve?.when ?? 0).toBeGreaterThan(eleven?.when ?? Number.MAX_SAFE_INTEGER);
  expect(readFileSync(join(MIGRATIONS, `${TAG}.sql`), 'utf8')).toBe('ALTER TABLE "agent_keys" ALTER COLUMN "sealing_key" DROP NOT NULL;\n');
});

test('after 0012 an enrollment without a sealing key is stored, and a key enrolled before keeps its row', async () => {
  const { client, db, migrateTo } = emptyDb();
  const store = agentKeyStore(() => db);
  const sealing = async (): Promise<{ agent: string; sealing_key: string | null }[]> =>
    (await client.query<{ agent: string; sealing_key: string | null }>('SELECT agent, sealing_key FROM agent_keys ORDER BY agent')).rows;
  try {
    await migrateTo(11);
    const legacy = newEnrolledAgent('agent000001');
    await enrollLegacyAgent(db, legacy);
    const [before] = await sealing();
    expect(before?.sealing_key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const fresh = newEnrolledAgent('agent000002');
    await addAgent(db, fresh.row.agent, TEST_OWNER);
    await expect(store.enroll(fresh.row)).rejects.toThrow();

    await migrateTo(12);
    const nullable = await client.query<{ is_nullable: string }>("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'agent_keys' AND column_name = 'sealing_key'");
    expect(nullable.rows).toEqual([{ is_nullable: 'YES' }]);
    expect(await sealing()).toEqual([{ agent: 'agent000001', sealing_key: before?.sealing_key ?? '' }]);
    expect(await store.find(legacy.row.keyId)).toEqual(legacy.row);

    await store.enroll(fresh.row);
    expect(await store.find(fresh.row.keyId)).toEqual(fresh.row);
    const again = newEnrolledAgent('agent000001');
    await store.enroll(again.row);
    expect(await store.find(again.row.keyId)).toEqual(again.row);
    expect(await store.find(legacy.row.keyId)).toBeNull();
    expect(await sealing()).toEqual([{ agent: 'agent000001', sealing_key: before?.sealing_key ?? '' }, { agent: 'agent000002', sealing_key: null }]);

    const overlap = newEnrolledAgent('agent000003');
    await addAgent(db, overlap.row.agent, TEST_OWNER);
    const { agent, owner, keyId, signingKey, enrolledBy, enrolledAt } = overlap.row;
    await client.query('INSERT INTO agent_keys (agent, owner, key_id, signing_key, sealing_key, enrolled_by, enrolled_at) VALUES ($1, $2, $3, $4, $5, $6, $7)', [agent, owner, keyId, signingKey, rawPublicKey(generateKeyPairSync('x25519').publicKey), enrolledBy, enrolledAt]);
    expect(await store.find(keyId)).toEqual(overlap.row);
    expect((await client.query('SELECT * FROM box_keys')).rows).toHaveLength(3);
  } finally {
    await client.close();
  }
}, PGLITE_START_MS);

test('0013 is journaled after 0012 and drops the box_keys view, then the sealing_key column', () => {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; when: number; tag: string }[] };
  const twelve = journal.entries.find((entry) => entry.idx === 12);
  const thirteen = journal.entries.find((entry) => entry.idx === 13);
  expect(thirteen).toMatchObject({ tag: DROP_TAG });
  expect(thirteen?.when ?? 0).toBeGreaterThan(twelve?.when ?? Number.MAX_SAFE_INTEGER);
  expect(readFileSync(join(MIGRATIONS, `${DROP_TAG}.sql`), 'utf8')).toBe('DROP VIEW IF EXISTS "box_keys";\n--> statement-breakpoint\nALTER TABLE "agent_keys" DROP COLUMN IF EXISTS "sealing_key";\n');
});

test('after 0013 the column and the view are gone, every key keeps its row and enrollment still works', async () => {
  const { client, db, migrateTo } = emptyDb();
  const store = agentKeyStore(() => db);
  try {
    await migrateTo(12);
    const legacy = newEnrolledAgent('agent000001');
    await enrollLegacyAgent(db, legacy);
    const fresh = newEnrolledAgent('agent000002');
    await addAgent(db, fresh.row.agent, TEST_OWNER);
    await store.enroll(fresh.row);

    await migrateTo();
    const columns = await client.query<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_name = 'agent_keys' AND column_name = 'sealing_key'");
    expect(columns.rows).toEqual([]);
    const views = await client.query<{ table_name: string }>("SELECT table_name FROM information_schema.views WHERE table_name = 'box_keys'");
    expect(views.rows).toEqual([]);
    expect(await store.find(legacy.row.keyId)).toEqual(legacy.row);
    expect(await store.find(fresh.row.keyId)).toEqual(fresh.row);

    const later = newEnrolledAgent('agent000003');
    await addAgent(db, later.row.agent, TEST_OWNER);
    await store.enroll(later.row);
    expect(await store.find(later.row.keyId)).toEqual(later.row);
    await migrateTo();
  } finally {
    await client.close();
  }
}, PGLITE_START_MS);
