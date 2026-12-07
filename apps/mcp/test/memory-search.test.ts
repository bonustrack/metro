import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { sql } from 'drizzle-orm';
import { memoryKeys } from '@metro-labs/connectors/memory-seal';
import { agentSpace } from '@metro-labs/connectors/db/memory';
import { MemoryCache } from '../src/memory-cache.ts';
import { MASTER, OWNER, PGLITE_START_MS, startApp, testDb, type TestApp, type TestDb } from './helpers.ts';
import { addOrganizations } from './skills-fixture.ts';
import { addRemoteAgent, AT, ok } from './memory-fixture.ts';

const REMOTE = 'remote00001';

let held: TestDb;
let app: TestApp;
let key = '';

const noFetch = (): Promise<Response> => Promise.reject(new Error('no vendor in this test'));

const note = (name: string, description: string, aliases: string, body: string): string =>
  `---\nname: ${name}\ndescription: "${description}"\nmetadata:\n  aliases: [${aliases}]\n---\n# ${name}\n${body}\n`;

beforeAll(async () => {
  held = await testDb();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await addOrganizations(held.db);
  ({ key } = await addRemoteAgent(held.db, REMOTE));
  app = await startApp(held.db, noFetch, { now: () => AT });
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await held.close();
});

describe('search', () => {
  test('answers grep-shaped lines: front matter matches first, then paths, then bodies; every word, any case', async () => {
    await ok(app, key, { command: 'create', path: '/memories/knowledge/facts/zebra.md', file_text: note('zebra', 'Where the Lisbon office is', 'office, HQ', 'Rua Augusta 1.') });
    await ok(app, key, { command: 'create', path: '/memories/entities/people/ana.md', file_text: note('ana', 'Ana, our designer', 'Ana Silva', 'Ana moved to the LISBON office in 2026.') });
    await ok(app, key, { command: 'create', path: '/memories/lisbon/office-notes.md', file_text: 'Nothing about cities here.\n' });
    await ok(app, key, { command: 'create', path: '/memories/other.md', file_text: 'Only lisbon.\n' });
    expect(await ok(app, key, { command: 'search', query: 'Lisbon office' })).toBe([
      '/memories/knowledge/facts/zebra.md:3: description: "Where the Lisbon office is"',
      '/memories/knowledge/facts/zebra.md:5: aliases: [office, HQ]',
      '/memories/lisbon/office-notes.md:1: Nothing about cities here.',
      '/memories/entities/people/ana.md:8: Ana moved to the LISBON office in 2026.',
    ].join('\n'));
  });

  test('a quoted phrase matches exactly, path limits the search, max_results caps the lines, and a miss says so', async () => {
    await ok(app, key, { command: 'create', path: '/memories/a/one.md', file_text: 'red apple\nred\nred\nred\n' });
    await ok(app, key, { command: 'create', path: '/memories/b/two.md', file_text: 'apple is red\n' });
    expect(await ok(app, key, { command: 'search', query: '"red apple"' })).toBe('/memories/a/one.md:1: red apple');
    expect(await ok(app, key, { command: 'search', query: 'red', path: '/memories/b' })).toBe('/memories/b/two.md:1: apple is red');
    expect(await ok(app, key, { command: 'search', query: 'red' })).toBe(['/memories/a/one.md:1: red apple', '/memories/a/one.md:2: red', '/memories/a/one.md:3: red', '/memories/b/two.md:1: apple is red'].join('\n'));
    expect(await ok(app, key, { command: 'search', query: 'red', max_results: 2 })).toBe(['/memories/a/one.md:1: red apple', '/memories/a/one.md:2: red', '[1 more notes match: narrow the query, or search one folder with path.]'].join('\n'));
    expect(await ok(app, key, { command: 'search', query: 'banana' })).toBe('No note in /memories matches this search.');
    const long = await ok(app, key, { command: 'search', query: 'apple', path: '/memories/b/two.md' });
    expect(long).toBe('/memories/b/two.md:1: apple is red');
    await ok(app, key, { command: 'create', path: '/memories/long.md', file_text: `${'word '.repeat(100)}\n` });
    expect((await ok(app, key, { command: 'search', query: 'word' })).length).toBe(200);
  });

  test('follows every write, from this machine or another, by seq', async () => {
    const other = await startApp(held.db, noFetch, { now: () => AT });
    try {
      await ok(app, key, { command: 'create', path: '/memories/a.md', file_text: 'alpha\n' });
      expect(await ok(app, key, { command: 'search', query: 'alpha' })).toBe('/memories/a.md:1: alpha');
      await ok(other, key, { command: 'str_replace', path: '/memories/a.md', old_str: 'alpha', new_str: 'beta' });
      await ok(other, key, { command: 'create', path: '/memories/c.md', file_text: 'alpha again\n' });
      expect(await ok(app, key, { command: 'search', query: 'alpha' })).toBe('/memories/c.md:1: alpha again');
      await ok(other, key, { command: 'rename', old_path: '/memories/c.md', new_path: '/memories/d.md' });
      await ok(other, key, { command: 'delete', path: '/memories/a.md' });
      expect(await ok(app, key, { command: 'view', path: '/memories' })).toBe("Here're the files and directories up to 2 levels deep in /memories, excluding hidden items and node_modules:\n12B\t/memories\n12B\t/memories/d.md");
    } finally {
      await other.close();
    }
  });
});

describe('the plain text cache', () => {
  test('one cold load per agent at a time, shared by its callers, and a row gone without a trace forces a full read', async () => {
    await ok(app, key, { command: 'create', path: '/memories/a.md', file_text: 'a' });
    await ok(app, key, { command: 'create', path: '/memories/b.md', file_text: 'b' });
    let reads = 0;
    const cache = new MemoryCache(() => {
      reads += 1;
      return held.db;
    }, memoryKeys(MASTER), () => AT);
    const [first, second] = await Promise.all([cache.notes(OWNER, agentSpace(REMOTE)), cache.notes(OWNER, agentSpace(REMOTE))]);
    expect(first).toBe(second);
    expect(reads).toBe(2);
    expect([...first.notes.values()].map((one) => one.path).sort()).toEqual(['a.md', 'b.md']);
    await cache.notes(OWNER, agentSpace(REMOTE));
    expect(reads).toBe(3);
    await held.db.execute(sql`DELETE FROM memory_notes WHERE store = ${REMOTE} AND size = 1 AND id IN (SELECT id FROM memory_notes WHERE store = ${REMOTE} ORDER BY seq LIMIT 1)`);
    expect([...(await cache.notes(OWNER, agentSpace(REMOTE))).notes.values()].map((one) => one.path)).toEqual(['b.md']);
  });

  test('runs one search per agent at a time, other agents meanwhile, and a failed one never blocks the next', async () => {
    const memory = app.deps.memory;
    const order: string[] = [];
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = memory.oneAtATime(OWNER, REMOTE, async () => {
      order.push('first starts');
      await held;
      order.push('first ends');
      return 1;
    });
    const failing = memory.oneAtATime(OWNER, REMOTE, () => Promise.reject(new Error('search failed')));
    const second = memory.oneAtATime(OWNER, REMOTE, () => {
      order.push('second');
      return Promise.resolve(2);
    });
    const other = memory.oneAtATime(OWNER, 'remote00002', () => {
      order.push('other agent');
      return Promise.resolve(3);
    });
    await Bun.sleep(5);
    expect(order).toEqual(['first starts', 'other agent']);
    release();
    expect(await failing.catch((err: unknown) => (err instanceof Error ? err.message : ''))).toBe('search failed');
    expect(await Promise.all([first, second, other])).toEqual([1, 2, 3]);
    expect(order).toEqual(['first starts', 'other agent', 'first ends', 'second']);
  });

  test('drops the least recently used agent past its size and any agent idle for 10 minutes', async () => {
    const two = await addRemoteAgent(held.db, 'remote00002');
    await ok(app, key, { command: 'create', path: '/memories/a.md', file_text: 'x'.repeat(600) });
    await ok(app, two.key, { command: 'create', path: '/memories/b.md', file_text: 'y'.repeat(600) });
    let now = AT;
    let reads = 0;
    const cache = new MemoryCache(() => {
      reads += 1;
      return held.db;
    }, memoryKeys(MASTER), () => now, { bytes: 1000, idleMs: 10 * 60_000 });
    await cache.notes(OWNER, agentSpace(REMOTE));
    await cache.notes(OWNER, agentSpace('remote00002'));
    reads = 0;
    await cache.notes(OWNER, agentSpace(REMOTE));
    expect(reads).toBe(2);
    reads = 0;
    await cache.notes(OWNER, agentSpace(REMOTE));
    expect(reads).toBe(1);
    now += 10 * 60_000;
    reads = 0;
    await cache.notes(OWNER, agentSpace(REMOTE));
    expect(reads).toBe(2);
  });
});
