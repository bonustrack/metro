import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { memoryReads } from '@metro-labs/connectors/db/memory-schema';
import { MEMORY_TOOL } from '@metro-labs/http/mcp-server-protocol';
import { OWNER, PGLITE_START_MS, rpc, startApp, testDb, type TestApp, type TestDb } from './helpers.ts';
import { addStore } from './memory-collections-fixture.ts';
import { listed, ok, refused, revisions, text, memory } from './memory-fixture.ts';
import { AT, BOSS, grant, memberKey, PLAIN, seedPeople, toEveryone, toMember } from './member-fixture.ts';
import { addSkill, callSkill, manifest, textOf, usesOf } from './skills-fixture.ts';

const HANDBOOK = 'store000001';
const CLIENTS = 'store000002';
const NOTES = 'store000003';

let held: TestDb;
let app: TestApp;
let plain = '';

const noFetch = (): Promise<Response> => Promise.reject(new Error('no vendor in this test'));

beforeAll(async () => {
  held = await testDb();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await seedPeople(held.db);
  await addStore(held.db, HANDBOOK, 'handbook', 'Handbook');
  await addStore(held.db, CLIENTS, 'clients', 'Clients');
  await addStore(held.db, NOTES, 'notes', 'Notes');
  await grant(held.db, { store: HANDBOOK }, toEveryone, '{}');
  await grant(held.db, { store: NOTES }, toMember(PLAIN), JSON.stringify({ write: 'deny' }));
  plain = (await memberKey(held.db, PLAIN, ['connectors', 'memory'])).key;
  app = await startApp(held.db, noFetch, { now: () => AT });
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await held.close();
});

describe('memory for a member key', () => {
  test('the memory tool speaks to the person, and /memories lists only the collections shared with them', async () => {
    const tools = await listed(app, plain);
    expect(tools.map((tool) => tool.name)).toEqual(['tool_search', 'tool_call', 'list_connectors', 'skill', 'skill_file', MEMORY_TOOL]);
    expect(tools.at(-1)?.description).toContain('There is no memory of your own here.');
    for (const path of ['/memories', '/memories/collections']) {
      const shown = await ok(app, plain, { command: 'view', path });
      expect(shown).toContain('/memories/collections/handbook');
      expect(shown).toContain('/memories/collections/notes');
      expect(shown).not.toContain('clients');
    }
  });

  test('there is no memory of their own, and a collection not shared is not one of theirs', async () => {
    expect(await refused(app, plain, { command: 'view', path: '/memories/MEMORY.md' })).toContain('you have no memory of your own here');
    expect(await refused(app, plain, { command: 'create', path: '/memories/topic.md', file_text: 'hello' })).toContain('you have no memory of your own here');
    expect(await refused(app, plain, { command: 'view', path: '/memories/collections/clients/MEMORY.md' })).toContain('is not a collection');
  });

  test('a write is recorded as that person, a grant that blocks writes refuses, and each view is counted for that person', async () => {
    await ok(app, plain, { command: 'create', path: '/memories/collections/handbook/MEMORY.md', file_text: 'Rules\n' });
    const [version] = await revisions(held.db);
    expect(version).toMatchObject({ kind: 'person', createdBy: PLAIN, agent: null, origin: null, token: null });
    expect(await refused(app, plain, { command: 'create', path: '/memories/collections/notes/a.md', file_text: 'x' })).toContain("blocked by your organization's policy: you may not create notes");
    expect(await ok(app, plain, { command: 'view', path: '/memories/collections/handbook/MEMORY.md' })).toContain('Rules');
    const search = text(await memory(app, plain, { command: 'search', query: 'Rules' }));
    expect(search).toContain('/memories/collections/handbook/MEMORY.md');
    app.deps.memory.counts.flush();
    let counted: (typeof memoryReads.$inferSelect)[] = [];
    for (let i = 0; i < 100 && counted.length === 0; i += 1) {
      await Bun.sleep(10);
      counted = await held.db.select().from(memoryReads);
    }
    expect(counted).toEqual([expect.objectContaining({ owner: OWNER, agent: null, userId: PLAIN, reads: 1 })]);
  });

  test('an admin reaches every collection without a grant', async () => {
    const boss = (await memberKey(held.db, BOSS, ['memory'])).key;
    expect(await ok(app, boss, { command: 'view', path: '/memories' })).toContain('/memories/collections/clients');
  });
});

describe('skills for a member key', () => {
  test('only the skills shared with the person are listed and loaded, and a load is counted for that person', async () => {
    await addSkill(held.db, { id: 'skill000001', name: 'shared-skill', files: [{ path: 'SKILL.md', bytes: manifest('shared-skill') }], agents: [] });
    await addSkill(held.db, { id: 'skill000002', name: 'secret-skill', files: [{ path: 'SKILL.md', bytes: manifest('secret-skill') }], agents: [] });
    await grant(held.db, { skill: 'skill000001' }, toEveryone);
    const skill = (await listed(app, plain)).find((tool) => tool.name === 'skill');
    expect(skill?.description).toContain('shared-skill');
    expect(skill?.description).not.toContain('secret-skill');
    expect(textOf(await callSkill(app, plain, 'skill', { name: 'shared-skill' }))).toContain('Do the task.');
    expect((await callSkill(app, plain, 'skill', { name: 'secret-skill' })).isError).toBe(true);
    const [use] = await usesOf(held.db, 1);
    expect(use).toMatchObject({ owner: OWNER, agent: null, userId: PLAIN, skill: 'skill000001', origin: 'key' });
  });

  test('the agent-only memory section is refused', async () => {
    const answer = (await (await rpc(app, plain, { jsonrpc: '2.0', id: 4, method: 'metro/memory' })).json()) as { error?: { code: number } };
    expect(answer.error?.code).toBe(-32601);
  });
});
