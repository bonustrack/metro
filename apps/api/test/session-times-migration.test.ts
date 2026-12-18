import { expect, test } from 'bun:test';
import { emptyDb, PGLITE_START_MS } from './pglite-db.ts';

const ORG = 'org_01TIMES000000000';
const AGENT = 'agent000001';

test('0058 adds when a session started and was last active, empty for the files saved before it', async () => {
  const { client, migrateTo } = emptyDb();
  try {
    await migrateTo(57);
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'times', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, name, added_at, slug) VALUES ($1, $2, 'box', 'tony.example', 'Tony', 'now', 'tony')", [AGENT, ORG]);
    await client.query("INSERT INTO agent_sessions (id, owner, agent, session, kind, path, size, created_at, updated_at) VALUES ('sess0000001', $1, $2, 's1', 'main', 's1.jsonl', 5, 1, 2)", [ORG, AGENT]);
    await migrateTo();
    expect((await client.query('SELECT started_at, last_at, size FROM agent_sessions')).rows).toEqual([{ started_at: null, last_at: null, size: 5 }]);
    await client.query("UPDATE agent_sessions SET started_at = 10, last_at = 20 WHERE id = 'sess0000001'");
    expect((await client.query('SELECT started_at, last_at FROM agent_sessions')).rows).toEqual([{ started_at: 10, last_at: 20 }]);
  } finally {
    await client.close();
  }
}, PGLITE_START_MS);
