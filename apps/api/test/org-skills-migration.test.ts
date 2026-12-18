import { expect, test } from 'bun:test';
import type { PGlite } from '@electric-sql/pglite';
import { emptyDb, PGLITE_START_MS } from './pglite-db.ts';

const ORG = 'org_01SKILLS0000000';

const refused = async (client: PGlite, query: string): Promise<boolean> => client.query(query).then(() => false, () => true);

test('0038 adds the skills tables: names unique per organization, every revision kept, and rows that go with their skill, agent, source and organization', async () => {
  const { client, migrateTo } = emptyDb();
  try {
    await migrateTo(37);
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'skills', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, added_at, slug) VALUES ('agent000001', $1, 'box', 'box.example', 'now', 'box')", [ORG]);
    await migrateTo(38);

    await client.query("INSERT INTO skill_sources (id, owner, repository, ref, folder, token, created_by, created_at) VALUES ('source00001', $1, 'example/skills', 'main', '', 'v1.x', 'user_01A', 1)", [ORG]);
    await client.query("INSERT INTO skills (id, owner, name, description, origin, source, revision, created_by, created_at, updated_at) VALUES ('skill000001', $1, 'report', 'Weekly report', 'page', NULL, 1, 'user_01A', 1, 1), ('skill000002', $1, 'synced', 'From GitHub', 'github', 'source00001', 1, 'user_01A', 1, 1)", [ORG]);
    await client.query("INSERT INTO skill_revisions (skill, revision, size, created_by, created_at) VALUES ('skill000001', 1, 3, 'user_01A', 1), ('skill000002', 1, 3, NULL, 1)");
    await client.query(`INSERT INTO skill_files (skill, revision, path, sha256, size) VALUES ('skill000001', 1, 'SKILL.md', '${'a'.repeat(64)}', 3), ('skill000002', 1, 'SKILL.md', '${'a'.repeat(64)}', 3)`);
    await client.query(`INSERT INTO skill_blobs (owner, sha256, body, size, created_at) VALUES ($1, '${'a'.repeat(64)}', 'v1.x', 3, 1)`, [ORG]);
    await client.query("INSERT INTO skill_agents (skill, agent, created_by, created_at) VALUES ('skill000001', 'agent000001', 'user_01A', 1)");

    expect(await refused(client, `INSERT INTO skills (id, owner, name, description, origin, revision, created_by, created_at, updated_at) VALUES ('skill000003', '${ORG}', 'report', 'x', 'page', 1, 'u', 1, 1)`)).toBe(true);
    expect(await refused(client, `INSERT INTO skills (id, owner, name, description, origin, revision, created_by, created_at, updated_at) VALUES ('skill000003', '${ORG}', 'other', 'x', 'github', 1, 'u', 1, 1)`)).toBe(true);
    expect(await refused(client, `INSERT INTO skills (id, owner, name, description, origin, revision, created_by, created_at, updated_at) VALUES ('skill000003', '${ORG}', 'other', 'x', 'chat', 1, 'u', 1, 1)`)).toBe(true);
    expect(await refused(client, `INSERT INTO skill_files (skill, revision, path, sha256, size) VALUES ('skill000001', 2, 'x.txt', '${'b'.repeat(64)}', 1)`)).toBe(true);
    expect(await refused(client, "UPDATE skill_sources SET status = 'done'")).toBe(true);

    await client.query("DELETE FROM agents WHERE id = 'agent000001'");
    expect((await client.query('SELECT 1 FROM skill_agents')).rows).toEqual([]);
    await client.query("DELETE FROM skill_sources WHERE id = 'source00001'");
    expect((await client.query<{ id: string }>('SELECT id FROM skills')).rows).toEqual([{ id: 'skill000001' }]);
    await client.query("DELETE FROM skills WHERE id = 'skill000001'");
    expect((await client.query('SELECT 1 FROM skill_files UNION ALL SELECT 1 FROM skill_revisions')).rows).toEqual([]);
    await client.query('DELETE FROM organizations WHERE id = $1', [ORG]);
    expect((await client.query('SELECT 1 FROM skill_blobs')).rows).toEqual([]);
  } finally {
    await client.close();
  }
}, PGLITE_START_MS);

test('0039 adds skill_imports: one answer per agent, gone with its agent', async () => {
  const { client, migrateTo } = emptyDb();
  try {
    await migrateTo(38);
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'skills', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, added_at, slug) VALUES ('agent000001', $1, 'box', 'box.example', 'now', 'box')", [ORG]);
    await migrateTo(39);
    await client.query(`INSERT INTO skill_imports (agent, answer, created_at) VALUES ('agent000001', '{"imported":[],"refused":[],"source":null}', 1)`);
    expect(await refused(client, `INSERT INTO skill_imports (agent, answer, created_at) VALUES ('agent000001', '{}', 2)`)).toBe(true);
    expect(await refused(client, `INSERT INTO skill_imports (agent, answer, created_at) VALUES ('agent000009', '{}', 2)`)).toBe(true);
    await client.query("DELETE FROM agents WHERE id = 'agent000001'");
    expect((await client.query('SELECT 1 FROM skill_imports')).rows).toEqual([]);
  } finally {
    await client.close();
  }
}, PGLITE_START_MS);

test('0072 drops skill_imports, which nothing reads or writes any more, rows and all', async () => {
  const { client, migrateTo } = emptyDb();
  try {
    await migrateTo(39);
    await client.query("INSERT INTO organizations (id, slug, created_at, updated_at) VALUES ($1, 'skills', 'now', 'now')", [ORG]);
    await client.query("INSERT INTO agents (id, owner, kind, host, added_at, slug) VALUES ('agent000001', $1, 'box', 'box.example', 'now', 'box')", [ORG]);
    await client.query(`INSERT INTO skill_imports (agent, answer, created_at) VALUES ('agent000001', '{}', 1)`);
    await migrateTo(71);
    expect((await client.query('SELECT 1 FROM skill_imports')).rows).toEqual([{ '?column?': 1 }]);
    await migrateTo();
    expect(await refused(client, 'SELECT 1 FROM skill_imports')).toBe(true);
    expect((await client.query<{ id: string }>('SELECT id FROM agents')).rows).toEqual([{ id: 'agent000001' }]);
  } finally {
    await client.close();
  }
}, PGLITE_START_MS);
