import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { enrollAgent, PGLITE_START_MS, startApp, testDb, type TestAgent, type TestApp, type TestDb } from './helpers.ts';
import { addOrganizations } from './skills-fixture.ts';
import { addRemoteAgent, AT, keyFor, memory, ok, refused, revisions, setUpMemory, text } from './memory-fixture.ts';

const BOX = 'agent000001';
const REMOTE = 'remote00001';

let held: TestDb;
let app: TestApp;
let box: TestAgent;
let key = '';
let tokenId = '';

const noFetch = (): Promise<Response> => Promise.reject(new Error('no vendor in this test'));

beforeAll(async () => {
  held = await testDb();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await addOrganizations(held.db);
  box = await enrollAgent(held.db, BOX);
  await setUpMemory(held.db, BOX);
  ({ key, tokenId } = await addRemoteAgent(held.db, REMOTE));
  app = await startApp(held.db, noFetch, { now: () => AT });
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await held.close();
});

describe('view', () => {
  test('a note answers its lines numbered 6 wide with its revision, a folder its notes 2 levels deep with sizes', async () => {
    expect(await ok(app, key, { command: 'create', path: '/memories/MEMORY.md', file_text: '# Index\n- [Ana](entities/people/ana.md)\n' })).toBe('File created successfully at: /memories/MEMORY.md (revision 1)');
    await ok(app, key, { command: 'create', path: '/memories/entities/people/ana.md', file_text: 'Ana\n' });
    await ok(app, key, { command: 'create', path: '/memories/entities/people/deep/bob.md', file_text: 'x'.repeat(2048) });
    expect(await ok(app, key, { command: 'view', path: '/memories/MEMORY.md' })).toBe("Here's the content of /memories/MEMORY.md (revision 1) with line numbers:\n     1\t# Index\n     2\t- [Ana](entities/people/ana.md)");
    expect(await ok(app, key, { command: 'view', path: '/memories' })).toBe([
      "Here're the files and directories up to 2 levels deep in /memories, excluding hidden items and node_modules:",
      '2.0K\t/memories',
      '40B\t/memories/MEMORY.md',
      '2.0K\t/memories/entities',
      '2.0K\t/memories/entities/people',
    ].join('\n'));
    expect(await ok(app, key, { command: 'view', path: '/memories/entities/people/' })).toBe([
      "Here're the files and directories up to 2 levels deep in /memories/entities/people, excluding hidden items and node_modules:",
      '2.0K\t/memories/entities/people',
      '4B\t/memories/entities/people/ana.md',
      '2.0K\t/memories/entities/people/deep',
      '2.0K\t/memories/entities/people/deep/bob.md',
    ].join('\n'));
  });

  test('an empty memory lists only its root; a missing note or folder answers the reference error', async () => {
    expect(await ok(app, key, { command: 'view', path: '/memories' })).toBe("Here're the files and directories up to 2 levels deep in /memories, excluding hidden items and node_modules:\n0B\t/memories");
    expect(await refused(app, key, { command: 'view', path: '/memories/nope.md' })).toBe('The path /memories/nope.md does not exist. Please provide a valid path.');
    expect(await refused(app, key, { command: 'view', path: '/memories/nope' })).toBe('The path /memories/nope does not exist. Please provide a valid path.');
  });

  test('view_range shows part of a note, and a long note is cut at 16,000 characters with how to read on', async () => {
    const lines = Array.from({ length: 400 }, (_, i) => `line ${String(i + 1)} ${'w'.repeat(60)}`);
    await ok(app, key, { command: 'create', path: '/memories/long.md', file_text: `${lines.join('\n')}\n` });
    expect(await ok(app, key, { command: 'view', path: '/memories/long.md', view_range: [2, 3] })).toBe(`Here's the content of /memories/long.md (revision 1) with line numbers:\n     2\t${lines[1] ?? ''}\n     3\t${lines[2] ?? ''}`);
    const whole = await ok(app, key, { command: 'view', path: '/memories/long.md' });
    expect(whole.length).toBeLessThan(16_200);
    const last = whole.split('\n').at(-1) ?? '';
    expect(last).toMatch(/^\[The note goes on after line (\d+) of 400: view the rest with view_range \[(\d+), 400\]\.\]$/);
    expect(await ok(app, key, { command: 'view', path: '/memories/long.md', view_range: [399, -1] })).toEndWith(`   400\t${lines[399] ?? ''}`);
    expect(await refused(app, key, { command: 'view', path: '/memories/long.md', view_range: [401, -1] })).toBe('Error: view_range starts at line 401, but /memories/long.md has 400 lines.');
    expect(await refused(app, key, { command: 'view', path: '/memories/long.md', view_range: [3, 2] })).toStartWith('Error: view_range must be [first, last]');
  });
});

describe('paths', () => {
  test('only /memories paths that follow the note rule work, and /memories/collections/ holds only the collections the agent was given', async () => {
    for (const path of ['/etc/passwd', '/memories/../x.md', '/memories/.hidden.md', 'MEMORY.md', '/memories/a/b/c/d/e/f/g.md']) {
      expect(await refused(app, key, { command: 'view', path })).toContain('is not a memory path. Paths start with /memories/. A note path is up to 5 folders');
    }
    expect(await refused(app, key, { command: 'create', path: '/memories/collections/team/x.md', file_text: 'x' })).toStartWith('Error: /memories/collections/team is not a collection of this agent. view /memories/collections lists the collections it has');
    expect(await ok(app, key, { command: 'view', path: '/memories/collections' })).toBe('This agent has no collection besides its own. An admin of the organization gives collections to agents on metro.box.');
    expect(await refused(app, key, { command: 'create', path: '/memories/collections/x.md', file_text: 'x' })).toStartWith('Error: /memories/collections/x.md is not a collection of this agent.');
    expect(await refused(app, key, { command: 'create', path: '/memories/notes', file_text: 'x' })).toStartWith('Error: /memories/notes is a folder. A note path ends with a file name ending in .md');
    expect(await refused(app, key, { command: 'forget', path: '/memories' })).toBe('Error: unknown command forget. The commands are view, create, str_replace, insert, delete, rename, search.');
  });
});

describe('create', () => {
  test('never overwrites by accident: an existing note needs the revision a view gave, and a stale one is refused', async () => {
    await ok(app, key, { command: 'create', path: '/memories/a.md', file_text: 'one\n' });
    const exists = await refused(app, key, { command: 'create', path: '/memories/a.md', file_text: 'two\n' });
    expect(exists).toBe('Error: File /memories/a.md already exists. View it, then call create again with its revision to replace it, or change part of it with str_replace.');
    expect(exists).not.toContain('revision 1');
    expect(await ok(app, key, { command: 'create', path: '/memories/a.md', file_text: 'two\n', revision: 1 })).toBe('File /memories/a.md replaced successfully (revision 2)');
    expect(await refused(app, key, { command: 'create', path: '/memories/a.md', file_text: 'three\n', revision: 1 })).toBe('Error: /memories/a.md changed since revision 1: view it again, then make your change again.');
    expect(await refused(app, key, { command: 'create', path: '/memories/b.md', file_text: 'x', revision: 1 })).toBe('Error: The path /memories/b.md does not exist. Call create without revision to make a new note.');
  });
});

describe('str_replace and insert', () => {
  test('str_replace changes text found exactly once and answers the changed lines with the new revision', async () => {
    await ok(app, key, { command: 'create', path: '/memories/p.md', file_text: 'a\nb\ncolor: blue\nd\ne\nf\ng\nh\ni\n' });
    expect(await ok(app, key, { command: 'str_replace', path: '/memories/p.md', old_str: 'color: blue', new_str: 'color: green' })).toBe([
      'The memory file has been edited (revision 2). A snippet of /memories/p.md with line numbers:',
      '     1\ta', '     2\tb', '     3\tcolor: green', '     4\td', '     5\te', '     6\tf', '     7\tg',
    ].join('\n'));
    expect(await refused(app, key, { command: 'str_replace', path: '/memories/p.md', old_str: 'purple', new_str: 'x' })).toBe('No replacement was performed, old_str `purple` did not appear verbatim in /memories/p.md.');
    await ok(app, key, { command: 'str_replace', path: '/memories/p.md', old_str: 'h\n' });
    await ok(app, key, { command: 'insert', path: '/memories/p.md', insert_line: 0, insert_text: 'x\n' });
    await ok(app, key, { command: 'insert', path: '/memories/p.md', insert_line: 1, insert_text: 'x' });
    expect(await refused(app, key, { command: 'str_replace', path: '/memories/p.md', old_str: 'x', new_str: 'y' })).toBe('No replacement was performed. Multiple occurrences of old_str `x` in lines: 1, 2. Please ensure it is unique');
    expect(await refused(app, key, { command: 'str_replace', path: '/memories/q.md', old_str: 'x', new_str: 'y' })).toBe('Error: The path /memories/q.md does not exist. Please provide a valid path.');
    expect(await refused(app, key, { command: 'str_replace', path: '/memories/p.md', old_str: 'a', new_str: 'b', revision: 2 })).toBe('Error: /memories/p.md changed since revision 2: view it again, then make your change again.');
  });

  test('insert adds lines after a line, 0 is the top, and a line out of range answers the reference error', async () => {
    await ok(app, key, { command: 'create', path: '/memories/todo.md', file_text: 'one\ntwo\n' });
    expect(await ok(app, key, { command: 'insert', path: '/memories/todo.md', insert_line: 2, insert_text: '- three\n' })).toBe('The file /memories/todo.md has been edited (revision 2).');
    await ok(app, key, { command: 'insert', path: '/memories/todo.md', insert_line: 0, insert_text: '# Todo' });
    expect(await ok(app, key, { command: 'view', path: '/memories/todo.md' })).toBe("Here's the content of /memories/todo.md (revision 3) with line numbers:\n     1\t# Todo\n     2\tone\n     3\ttwo\n     4\t- three");
    expect(await refused(app, key, { command: 'insert', path: '/memories/todo.md', insert_line: 5, insert_text: 'x' })).toBe('Error: Invalid `insert_line` parameter: 5. It should be within the range of lines of the file: [0, 4]');
    expect(await refused(app, key, { command: 'insert', path: '/memories/none.md', insert_line: 0, insert_text: 'x' })).toBe('Error: The path /memories/none.md does not exist');
  });
});

describe('delete and rename', () => {
  test('one note at a time: a folder is refused with its number of notes, and the root cannot go', async () => {
    await ok(app, key, { command: 'create', path: '/memories/old/a.md', file_text: 'a' });
    await ok(app, key, { command: 'create', path: '/memories/old/b.md', file_text: 'b' });
    expect(await refused(app, key, { command: 'delete', path: '/memories/old' })).toBe('Error: /memories/old is a folder with 2 notes. Delete its notes one at a time.');
    expect(await refused(app, key, { command: 'delete', path: '/memories' })).toBe('Error: /memories itself cannot be deleted.');
    expect(await refused(app, key, { command: 'rename', old_path: '/memories/old', new_path: '/memories/new' })).toBe('Error: /memories/old is a folder with 2 notes. Rename its notes one at a time.');
    expect(await ok(app, key, { command: 'delete', path: '/memories/old/a.md' })).toBe('Successfully deleted /memories/old/a.md');
    expect(await refused(app, key, { command: 'delete', path: '/memories/old/a.md' })).toBe('Error: The path /memories/old/a.md does not exist');
    expect(await refused(app, key, { command: 'rename', old_path: '/memories/old/a.md', new_path: '/memories/x.md' })).toBe('Error: The path /memories/old/a.md does not exist');
    await ok(app, key, { command: 'create', path: '/memories/c.md', file_text: 'c' });
    expect(await refused(app, key, { command: 'rename', old_path: '/memories/c.md', new_path: '/memories/old/b.md' })).toBe('Error: The destination /memories/old/b.md already exists');
    expect(await ok(app, key, { command: 'rename', old_path: '/memories/old/b.md', new_path: '/memories/new/b.md' })).toBe('Successfully renamed /memories/old/b.md to /memories/new/b.md');
    expect(await ok(app, key, { command: 'view', path: '/memories/new/b.md' })).toBe("Here's the content of /memories/new/b.md (revision 2) with line numbers:\n     1\tb");
    expect(await refused(app, key, { command: 'delete', path: '/memories/c.md', revision: 9 })).toBe('Error: /memories/c.md changed since revision 9: view it again, then make your change again.');
    expect(await ok(app, key, { command: 'create', path: '/memories/old/a.md', file_text: 'back' })).toBe('File created successfully at: /memories/old/a.md (revision 3)');
  });
});

describe('who wrote each version', () => {
  test('an access key records key and its id, a box records box, the thread comes from _meta, and only a box may say routine', async () => {
    await ok(app, key, { command: 'create', path: '/memories/k.md', file_text: 'k' }, { 'box.metro/thread': 'worker', 'box.metro/writer': 'routine' });
    await ok(app, box.token, { command: 'create', path: '/memories/b.md', file_text: 'b' }, { 'box.metro/thread': 'main' });
    await ok(app, box.token, { command: 'create', path: '/memories/r.md', file_text: 'r' }, { 'box.metro/writer': 'routine', 'box.metro/thread': 'nonsense' });
    const rows = await revisions(held.db);
    expect(rows.map((row) => [row.kind, row.origin, row.token, row.thread, row.createdBy])).toEqual([
      ['agent', 'key', tokenId, 'worker', null],
      ['agent', 'box', null, 'main', null],
      ['routine', 'box', null, null, null],
    ]);
  });

  test('a box and its own key share one memory, a key never reaches another agent, and a box not set up yet is told so', async () => {
    const own = await keyFor(held.db, BOX, ['memory']);
    await ok(app, box.token, { command: 'create', path: '/memories/both.md', file_text: 'from the box' });
    expect(await ok(app, own.key, { command: 'view', path: '/memories/both.md' })).toContain('from the box');
    const shared = await addRemoteAgent(held.db, 'remote00002');
    await ok(app, shared.key, { command: 'create', path: '/memories/mine.md', file_text: 'only for remote00002' });
    expect(await refused(app, key, { command: 'view', path: '/memories/mine.md' })).toBe('The path /memories/mine.md does not exist. Please provide a valid path.');
    const later = await enrollAgent(held.db, 'agent000002');
    const answer = await memory(app, later.token, { command: 'view', path: '/memories' });
    expect(answer.isError).toBe(true);
    expect(text(answer)).toBe("This agent's memory is still on its server. It moves to Metro when the server updates.");
  });
});
