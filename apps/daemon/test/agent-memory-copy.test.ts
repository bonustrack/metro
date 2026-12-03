import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { symlinkSync } from 'node:fs';
import { TREE_SCRIPT, treeStateAsAgent } from '../src/agent-user/agent-async.ts';
import { FakeMemoryApi, memoryBox, memoryFor, type MemoryBox } from './agent-memory-helper.ts';

const boxes: MemoryBox[] = [];
afterEach(() => {
  for (const b of boxes.splice(0)) rmSync(b.dir, { recursive: true, force: true });
});
const made = (): MemoryBox => {
  const b = memoryBox();
  boxes.push(b);
  return b;
};

const mode = (path: string): number => statSync(path).mode & 0o777;
const copied = (b: MemoryBox, path: string): string => readFileSync(join(b.memoryHome, 'notes', ...path.split('/')), 'utf8');
const inCopy = (b: MemoryBox, path: string): boolean => existsSync(join(b.memoryHome, 'notes', ...path.split('/')));

function movedApi(): FakeMemoryApi {
  const api = new FakeMemoryApi();
  api.moved = true;
  api.imported = { imported: 0, refused: [] };
  return api;
}

describe('the memory copy on the box', () => {
  test('holds the notes Metro keeps, folders 755 and files 644, with the cursor in Metro\'s folder', async () => {
    const b = made();
    const api = movedApi();
    api.put('MEMORY.md', '- [Ada](entities/people/ada.md)\n');
    api.put('entities/people/ada.md', '# Ada\n');
    const memory = memoryFor(b, api);
    const report = await memory.copy.sync();
    expect(report).toEqual({ ok: true, moved: true, matches: true });
    expect(copied(b, 'entities/people/ada.md')).toBe('# Ada\n');
    expect([mode(b.memoryHome), mode(join(b.memoryHome, 'notes')), mode(join(b.memoryHome, 'notes', 'entities', 'people'))]).toEqual([0o755, 0o755, 0o755]);
    expect(mode(join(b.memoryHome, 'notes', 'MEMORY.md'))).toBe(0o644);
    expect(mode(join(b.agents, 'memory-copy.json'))).toBe(0o600);
    expect(api.asked.map((ask) => ask.body.have)).toEqual([0]);
    await memory.copy.sync();
    expect(api.asked.at(-1)?.body.have).toBe(2);
  });

  test('follows changes, deletions and moves, and asks only for what changed', async () => {
    const b = made();
    const api = movedApi();
    api.put('a.md', 'A');
    api.put('b.md', 'B');
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    api.put('a.md', 'A2');
    api.put('b.md', null);
    const c = api.put('c.md', 'C');
    Object.assign(c, { path: 'folder/c.md', revision: 2 });
    api.put('d.md', 'D');
    const report = await memory.copy.sync();
    expect(report.matches).toBe(true);
    expect(copied(b, 'a.md')).toBe('A2');
    expect(inCopy(b, 'b.md')).toBe(false);
    expect(inCopy(b, 'folder/c.md')).toBe(true);
    expect(memory.copy.disk().map((note) => note.path)).toEqual(['a.md', 'd.md', 'folder/c.md']);
  });

  test('reads a large memory in pages, and a copy that differs from the set is read again from 0', async () => {
    const b = made();
    const api = movedApi();
    api.pageBytes = 10;
    for (const name of ['a', 'b', 'c', 'd']) api.put(`${name}.md`, `${name.repeat(8)}`);
    const memory = memoryFor(b, api);
    expect((await memory.copy.sync()).matches).toBe(true);
    expect(api.asked.filter((ask) => ask.name === 'sync')).toHaveLength(4);
    writeFileSync(join(b.memoryHome, 'notes', 'stray.md'), 'not from Metro');
    writeFileSync(join(b.memoryHome, 'notes', 'a.md'), 'tampered');
    const restarted = memoryFor(b, api);
    api.asked.length = 0;
    expect((await restarted.copy.sync()).matches).toBe(true);
    expect(api.asked[0]?.body.have).toBe(0);
    expect(copied(b, 'a.md')).toBe('aaaaaaaa');
    expect(inCopy(b, 'stray.md')).toBe(false);
  });

  test('a cursor that misses a change is caught by the set hash and read again in full', async () => {
    const b = made();
    const api = movedApi();
    api.put('a.md', 'A');
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    const hidden = api.put('b.md', 'B');
    hidden.seq = 0;
    api.asked.length = 0;
    expect((await memory.copy.sync()).matches).toBe(true);
    expect(api.asked.map((ask) => ask.body.have)).toEqual([1, 0]);
    expect(copied(b, 'b.md')).toBe('B');
  });

  test('a failure, agent_key_missing included, keeps the copy as it is', async () => {
    const b = made();
    const api = movedApi();
    api.put('a.md', 'A');
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    for (const fail of ['drop' as const, { status: 503, body: { error: 'down' } }, { status: 401, body: { error: 'not enrolled', code: 'agent_key_missing' } }]) {
      api.fail = fail;
      expect((await memory.copy.sync()).ok).toBe(false);
      expect(copied(b, 'a.md')).toBe('A');
      expect(memory.copy.error).not.toBeNull();
    }
    api.fail = null;
    expect((await memory.copy.sync()).ok).toBe(true);
    expect(memory.copy.error).toBeNull();
  });

  test('a memory the api does not show as moved leaves the copy alone', async () => {
    const b = made();
    const api = movedApi();
    api.put('a.md', 'A');
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    api.moved = false;
    writeFileSync(join(b.agents, 'memory-copy.json'), '{"version":1,"seq":0,"notes":[]}');
    const restarted = memoryFor(b, api);
    expect(await restarted.copy.sync()).toEqual({ ok: true, moved: false, matches: false });
    expect(copied(b, 'a.md')).toBe('A');
  });

  test('nothing is asked before the agent is enrolled with its organization', async () => {
    const b = made();
    const api = movedApi();
    expect((await memoryFor(b, api, { key: null }).copy.sync()).ok).toBe(false);
    expect(api.asked).toEqual([]);
  });

  test('refuses a note path that leaves the folder, a hidden or too deep one, and a text that does not match its hash', async () => {
    const b = made();
    const api = movedApi();
    const memory = memoryFor(b, api);
    for (const path of ['../escape.md', '.hidden.md', 'a/../../b.md', 'a/b/c/d/e/f/g.md', 'bad\nname.md', '/etc/passwd.md']) {
      api.notes.clear();
      const note = api.put('ok.md', 'x');
      note.path = path;
      expect((await memory.copy.sync()).ok).toBe(false);
      expect(memory.copy.error).toContain('cannot read');
    }
    expect(existsSync(join(b.dir, 'escape.md'))).toBe(false);
    expect(existsSync(join(b.memoryHome, 'escape.md'))).toBe(false);
    api.notes.clear();
    api.put('ok.md', 'x');
    const real = api.api.fetch;
    const forged = async (url: string, init: RequestInit): Promise<Response> => {
      const res = await real(url, init);
      const body = (await res.json()) as { notes?: { text: string }[] };
      for (const note of body.notes ?? []) note.text = 'swapped';
      return new Response(JSON.stringify(body), { status: res.status });
    };
    const forgedMemory = memoryFor(b, { ...api, api: { ...api.api, fetch: forged } } as unknown as FakeMemoryApi);
    expect((await forgedMemory.copy.sync()).ok).toBe(false);
    expect(forgedMemory.copy.error).toContain('does not match');
  });

  test('a note and a folder of the same name keep the copy usable and its hash right', async () => {
    const b = made();
    const api = movedApi();
    api.put('a.md', 'file');
    api.put('a.md/b.md', 'inside');
    const memory = memoryFor(b, api);
    expect((await memory.copy.sync()).matches).toBe(true);
    expect(memory.copy.liveSet()).toBe(api.set());
    expect(copied(b, 'a.md')).toBe('file');
    expect(await memory.copy.sync()).toEqual({ ok: true, moved: true, matches: true });
  });
});

function sha(text: string): string {
  return new Bun.CryptoHasher('sha256').update(text).digest('hex');
}

describe('the copy folder', () => {
  test('never writes outside notes, even when asked by a hostile path', () => {
    const b = made();
    mkdirSync(b.memoryHome, { recursive: true });
    const memory = memoryFor(b, new FakeMemoryApi());
    expect(() => {
      memory.copy.apply({ id: 'x', path: '../x.md', revision: 1, deleted: false, size: 1, sha256: sha('x'), text: 'x' });
    }).toThrow();
    expect(existsSync(join(b.memoryHome, 'x.md'))).toBe(false);
  });
});

describe('the copy is never wiped by a bad record or an answer it did not expect', () => {
  test('an unreadable entry of memory-copy.json drops only that entry, and the copy is read again in full', async () => {
    const b = made();
    const api = movedApi();
    api.put('a.md', 'A');
    api.put('b.md', 'B');
    await memoryFor(b, api).copy.sync();
    const file = join(b.agents, 'memory-copy.json');
    const state = JSON.parse(readFileSync(file, 'utf8')) as { notes: Record<string, unknown>[] };
    state.notes[0] = { id: 'broken' };
    writeFileSync(file, JSON.stringify(state));
    const memory = memoryFor(b, api);
    expect(memory.copy.noteAt('b.md')?.revision).toBe(1);
    expect(memory.copy.noteAt('a.md')).toBeNull();
    expect(await memory.copy.sync()).toEqual({ ok: true, moved: true, matches: true });
    expect(api.asked.at(-1)?.body.have).toBe(0);
    expect(copied(b, 'a.md')).toBe('A');
  });

  test("an agent row replaced while the record is unreadable gets the copy's notes from the disk, and a moved: false answer never touches the copy", async () => {
    const b = made();
    const api = movedApi();
    api.put('a.md', 'A');
    api.put('people/ada.md', 'Ada');
    await memoryFor(b, api).copy.sync();
    writeFileSync(join(b.agents, 'memory-move.json'), JSON.stringify({ version: 1, moved: true, movedAt: 1, folder: null }));
    writeFileSync(join(b.agents, 'memory-copy.json'), 'not json');
    api.notes.clear();
    api.moved = false;
    api.imported = null;
    const replaced = memoryFor(b, api);
    expect(await replaced.copy.sync()).toEqual({ ok: true, moved: false, matches: false });
    expect(copied(b, 'a.md')).toBe('A');
    await replaced.care();
    expect(api.asked.filter((ask) => ask.name === 'import').at(-1)?.body).toEqual({ notes: [{ path: 'a.md', text: 'A' }, { path: 'people/ada.md', text: 'Ada' }] });
    expect(copied(b, 'people/ada.md')).toBe('Ada');
  });

  test('every note deleted while the box was away: an empty full answer with the empty set clears the copy, so the tools write again', async () => {
    const b = made();
    const api = movedApi();
    api.put('a.md', 'A');
    api.put('b.md', 'B');
    await memoryFor(b, api).copy.sync();
    writeFileSync(join(b.agents, 'memory-move.json'), JSON.stringify({ version: 1, moved: true, movedAt: 1, folder: null }));
    api.put('a.md', null);
    api.put('b.md', null);
    writeFileSync(join(b.agents, 'memory-copy.json'), 'not json');
    const memory = memoryFor(b, api);
    expect(await memory.copy.sync()).toEqual({ ok: true, moved: true, matches: true });
    expect([inCopy(b, 'a.md'), inCopy(b, 'b.md')]).toEqual([false, false]);
    expect(await memory.change('memory_write', { path: 'a.md', text: 'A again' }, 'agent')).toMatchObject({ error: false });
    expect(api.at('a.md')).toMatchObject({ deleted: false, text: 'A again' });
  });

  test('an empty full answer whose set is not empty is not trusted, and the copy stays', async () => {
    const b = made();
    const api = movedApi();
    api.put('a.md', 'A');
    await memoryFor(b, api).copy.sync();
    writeFileSync(join(b.agents, 'memory-copy.json'), 'not json');
    api.fail = { status: 200, body: { moved: true, set: api.set(), seq: 0, more: false, notes: [] } };
    api.failOn = 'sync';
    await memoryFor(b, api).copy.sync();
    expect(copied(b, 'a.md')).toBe('A');
  });
});

describe('the old memory folder is checked without following a link', () => {
  const runScript = (path: string): number | null => spawnSync('/bin/sh', ['-c', `PATH=/usr/bin:/bin; export PATH\n${TREE_SCRIPT}`, 'metro', path]).status;

  test('absent, empty folders, a file deep inside, a link inside or a link instead of the folder, as the agent and here', async () => {
    const b = made();
    const root = join(b.dir, 'old');
    const cases: [string, () => void, number, string][] = [
      ['absent', () => undefined, 3, 'absent'],
      ['empty folders', () => { mkdirSync(join(root, 'a', 'b'), { recursive: true }); }, 0, 'empty'],
      ['a link inside', () => { symlinkSync('/etc/hosts', join(root, 'a', 'link.md')); }, 4, 'holds'],
    ];
    for (const [, make, status, state] of cases) {
      make();
      expect(runScript(root)).toBe(status);
      expect(await treeStateAsAgent(root, null)).toBe(state);
    }
    rmSync(join(root, 'a', 'link.md'));
    writeFileSync(join(root, 'a', 'b', 'note.md'), 'x');
    expect([runScript(root), await treeStateAsAgent(root, null)]).toEqual([4, 'holds']);
    const linked = join(b.dir, 'linked');
    symlinkSync(join(b.dir, 'nowhere'), linked);
    expect([runScript(linked), await treeStateAsAgent(linked, null)]).toEqual([4, 'holds']);
  });
});
