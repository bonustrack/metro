import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { lstatSync, symlinkSync } from 'node:fs';
import { readOld, TooLarge, walkOld, within } from '../src/agent-memory/old-folder.ts';
import { FakeMemoryApi, memoryBox, memoryFor, oldNote, type MemoryBox } from './agent-memory-helper.ts';

const boxes: MemoryBox[] = [];
afterEach(() => {
  for (const b of boxes.splice(0)) rmSync(b.dir, { recursive: true, force: true });
});
const made = (): MemoryBox => {
  const b = memoryBox();
  boxes.push(b);
  return b;
};

const BIG = 'x'.repeat(1024 * 1024 + 1);
const imports = (api: FakeMemoryApi): Record<string, unknown>[] => api.asked.filter((ask) => ask.name === 'import').map((ask) => ask.body);
const serverText = (api: FakeMemoryApi, path: string): string | null | undefined => api.at(path)?.text;

function oldMemory(b: MemoryBox): void {
  oldNote(b, 'MEMORY.md', '- [Ada](entities/people/ada.md)\n');
  oldNote(b, 'entities/people/ada.md', '# Ada\n');
  oldNote(b, 'workstreams/active/w.md', '---\nstatus: active\n---\n');
  oldNote(b, 'big.md', BIG);
  oldNote(b, 'photo.png', Buffer.from([0xff, 0xd8, 0xff, 0x00]));
}

describe('the one-time move of the memory folder', () => {
  test('imports every note, loads the copy, keeps the old folder in Metro\'s folder and the refused notes in the agent\'s home', async () => {
    const b = made();
    oldMemory(b);
    const api = new FakeMemoryApi();
    let told = 0;
    const memory = memoryFor(b, api, { onMoved: () => { told += 1; } });
    await memory.copy.sync();
    expect(memory.wanted()).toBe(true);
    await memory.run();
    expect(memory.moved()).toBe(true);
    expect(told).toBe(1);
    const sent = imports(api)[0]?.notes as { path: string; text?: string; size?: number }[];
    expect(sent[0]?.path).toBe('MEMORY.md');
    expect(sent.find((n) => n.path === 'big.md')).toEqual({ path: 'big.md', size: BIG.length });
    expect(sent.find((n) => n.path === 'photo.png')).toEqual({ path: 'photo.png', size: 4 });
    expect(readFileSync(join(b.memoryHome, 'notes', 'entities', 'people', 'ada.md'), 'utf8')).toBe('# Ada\n');
    expect(memory.copyDir()).toBe(join(b.memoryHome, 'notes'));
    expect(readFileSync(join(b.backup, 'big.md'), 'utf8')).toBe(BIG);
    expect(statSync(b.backup).mode & 0o777).toBe(0o700);
    expect(statSync(join(b.backup, 'MEMORY.md')).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(b.home, 'memory-not-moved', 'big.md'), 'utf8')).toBe(BIG);
    expect(existsSync(join(b.home, 'memory-not-moved', 'photo.png'))).toBe(true);
    expect(existsSync(b.oldFolder)).toBe(false);
    expect(memory.imported()?.refused.map((r) => r.path).sort()).toEqual(['big.md', 'photo.png']);
    const record = JSON.parse(readFileSync(join(b.agents, 'memory-move.json'), 'utf8')) as Record<string, unknown>;
    expect(record).toMatchObject({ moved: true, cleaned: true, project: b.oldFolder.split('/').at(-2) });
    expect(memory.wanted()).toBe(false);
  });

  test('when api.metro.box is down the agent keeps its folder, and the move waits for an answer and a pause, with the session stopped or not', async () => {
    const b = made();
    oldMemory(b);
    const api = new FakeMemoryApi();
    let now = 1_000_000;
    const memory = memoryFor(b, api, { now: () => now });
    await memory.copy.sync();
    api.fail = { status: 503, body: { error: 'down' } };
    api.failOn = 'import';
    await memory.run();
    expect(memory.moved()).toBe(false);
    expect(existsSync(join(b.oldFolder, 'entities', 'people', 'ada.md'))).toBe(true);
    expect(api.moved).toBe(false);
    expect(memory.wanted()).toBe(false);
    now += 1_000;
    api.fail = null;
    await memory.copy.sync();
    expect(memory.wanted()).toBe(false);
    now += 30 * 60_000;
    expect(memory.wanted()).toBe(true);
    await memory.run();
    expect(memory.moved()).toBe(true);
  });

  test('after five failed moves it stops trying until Metro restarts, with the session stopped or not', async () => {
    const b = made();
    oldMemory(b);
    const api = new FakeMemoryApi();
    let now = 1_000_000;
    const memory = memoryFor(b, api, { now: () => now });
    api.failOn = 'import';
    for (let i = 0; i < 5; i += 1) {
      api.fail = null;
      now += 7 * 60 * 60_000;
      await memory.copy.sync();
      expect(memory.wanted()).toBe(true);
      api.fail = { status: 500, body: { error: 'broken' } };
      await memory.run();
    }
    api.fail = null;
    now += 7 * 60 * 60_000;
    await memory.copy.sync();
    expect(memory.wanted()).toBe(false);
    expect(imports(api)).toHaveLength(5);
    expect(memoryFor(b, api, { now: () => now }).wanted()).toBe(false);
  });

  test('a failed snapshot or move leaves one backup, the newest', async () => {
    const b = made();
    oldMemory(b);
    const api = new FakeMemoryApi();
    let now = 1_000_000;
    const memory = memoryFor(b, api, { now: () => now });
    await memory.copy.sync();
    api.fail = 'drop';
    api.failOn = 'import';
    await memory.run();
    rmSync(join(b.agents, 'memory-move.json'));
    for (let i = 0; i < 3; i += 1) {
      now += 7 * 60 * 60_000;
      const again = memoryFor(b, api, { now: () => now });
      api.fail = null;
      await again.copy.sync();
      api.fail = 'drop';
      await again.run();
      rmSync(join(b.agents, 'memory-move.json'));
    }
    expect(readdirSync(join(b.backup, '..')).filter((name) => name.startsWith('memory-before-move'))).toEqual(['memory-before-move']);
    expect(readFileSync(join(b.backup, 'entities', 'people', 'ada.md'), 'utf8')).toBe('# Ada\n');
  });

  test('an import that landed while the copy did not load is finished later with the notes written since, and an edit made on the page is kept', async () => {
    const b = made();
    oldMemory(b);
    oldNote(b, 'edited-on-page.md', 'box text');
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    api.fail = 'drop';
    api.failOn = 'sync';
    await memory.run();
    expect(memory.moved()).toBe(false);
    expect(api.moved).toBe(true);
    oldNote(b, 'entities/people/ada.md', '# Ada\n- 2026-12-02: likes tea.\n');
    oldNote(b, 'knowledge/facts/new.md', 'written after the import');
    api.put('edited-on-page.md', 'page text', 'person');
    api.fail = null;
    await memory.copy.sync();
    await memory.run();
    expect(memory.moved()).toBe(true);
    expect(imports(api)).toHaveLength(2);
    expect(serverText(api, 'entities/people/ada.md')).toBe('# Ada\n- 2026-12-02: likes tea.\n');
    expect(serverText(api, 'knowledge/facts/new.md')).toBe('written after the import');
    expect(serverText(api, 'edited-on-page.md')).toBe('page text');
    expect(existsSync(join(b.home, 'memory-not-moved', 'knowledge'))).toBe(false);
  });

  test('a note the agent deleted after the snapshot does not come back with the move, and goes nowhere', async () => {
    for (const failOn of ['import', 'sync']) {
      const b = made();
      oldMemory(b);
      oldNote(b, 'gone.md', 'deleted by the agent before the switch');
      mkdirSync(b.backup, { recursive: true });
      writeFileSync(join(b.backup, 'older-move.md'), 'kept from an earlier snapshot');
      const api = new FakeMemoryApi();
      const memory = memoryFor(b, api);
      await memory.copy.sync();
      api.fail = 'drop';
      api.failOn = failOn;
      await memory.run();
      expect(memory.moved()).toBe(false);
      rmSync(join(b.oldFolder, 'gone.md'));
      api.fail = null;
      await memory.copy.sync();
      await memory.run();
      expect(memory.moved()).toBe(true);
      expect(api.at('gone.md')?.deleted).toBe(true);
      expect(api.asked.find((ask) => ask.name === 'delete')?.body).toEqual({ path: 'gone.md', revision: 1, kind: 'agent' });
      expect(api.at('older-move.md')).toBeUndefined();
      expect(existsSync(join(b.memoryHome, 'notes', 'gone.md'))).toBe(false);
      expect(existsSync(join(b.home, 'memory-not-moved', 'gone.md'))).toBe(false);
      expect(serverText(api, 'entities/people/ada.md')).toBe('# Ada\n');
      expect((await memory.copy.sync()).matches).toBe(true);
      expect(readdirSync(join(b.backup, '..')).filter((name) => name.startsWith('memory-before-move-'))).toEqual([]);
      expect(existsSync(join(b.backup, 'older-move.md'))).toBe(false);
    }
  });

  test('a note written after the snapshot that api.metro.box refuses goes to memory-not-moved too', async () => {
    const b = made();
    oldNote(b, 'MEMORY.md', 'index');
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    api.fail = 'drop';
    api.failOn = 'sync';
    await memory.run();
    oldNote(b, 'late-big.md', BIG);
    oldNote(b, '.hidden.md', 'secretish');
    api.fail = null;
    await memory.copy.sync();
    await memory.run();
    expect(memory.moved()).toBe(true);
    expect(readFileSync(join(b.home, 'memory-not-moved', 'late-big.md'), 'utf8')).toBe(BIG);
    expect(readFileSync(join(b.home, 'memory-not-moved', '.hidden.md'), 'utf8')).toBe('secretish');
    expect(readFileSync(join(b.backup, 'late-big.md'), 'utf8')).toBe(BIG);
  });

  test('an empty or missing memory folder moves too, so the agent can start writing through Metro', async () => {
    const b = made();
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    await memory.run();
    expect(memory.moved()).toBe(true);
    expect(imports(api)[0]).toEqual({ notes: [] });
  });

  test('a custom autoMemoryDirectory is imported and left where it is, and the home project is named as moved', async () => {
    const b = made();
    const custom = join(b.home, 'notes');
    mkdirSync(custom, { recursive: true });
    writeFileSync(join(custom, 'MEMORY.md'), 'custom index');
    writeFileSync(join(b.claude, 'settings.json'), JSON.stringify({ autoMemoryDirectory: '~/notes' }));
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    await memory.run();
    expect(memory.moved()).toBe(true);
    expect(serverText(api, 'MEMORY.md')).toBe('custom index');
    expect(existsSync(join(custom, 'MEMORY.md'))).toBe(true);
    expect(memory.project()).toBe(b.oldFolder.split('/').at(-2) ?? '');
  });

  test('an agent moved to another organization keeps its copy and never imports again', async () => {
    const b = made();
    oldMemory(b);
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    await memory.run();
    const count = imports(api).length;
    api.fail = { status: 401, body: { error: 'This agent is not enrolled.', code: 'agent_key_missing' } };
    const restarted = memoryFor(b, api);
    expect((await restarted.copy.sync()).ok).toBe(false);
    expect(readFileSync(join(b.memoryHome, 'notes', 'MEMORY.md'), 'utf8')).toBe('- [Ada](entities/people/ada.md)\n');
    expect(restarted.wanted()).toBe(false);
    api.fail = null;
    expect(await restarted.copy.sync()).toEqual({ ok: true, moved: true, matches: true });
    await restarted.care();
    expect(imports(api)).toHaveLength(count);
  });

  test('a box that moved but finds no memory on api.metro.box imports its copy again', async () => {
    const b = made();
    oldMemory(b);
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    await memory.run();
    api.notes.clear();
    api.moved = false;
    api.imported = null;
    await memory.care();
    expect(api.moved).toBe(true);
    expect(serverText(api, 'entities/people/ada.md')).toBe('# Ada\n');
    expect(readFileSync(join(b.memoryHome, 'notes', 'entities', 'people', 'ada.md'), 'utf8')).toBe('# Ada\n');
  });
});

describe('what the move reads, and what it leaves behind', () => {
  test('a memory folder outside the home is read without following links, so a file Metro keeps never becomes a note', async () => {
    const b = made();
    const secret = join(b.dir, 'metro-dot', 'agents', 'agent-key.json');
    mkdirSync(join(secret, '..'), { recursive: true });
    writeFileSync(secret, 'SECRET-SIGNING-KEY');
    const outside = join(b.dir, 'elsewhere', 'mem');
    mkdirSync(join(outside, 'sub'), { recursive: true });
    writeFileSync(join(outside, 'MEMORY.md'), 'index');
    symlinkSync(secret, join(outside, 'key.md'));
    symlinkSync(join(secret, '..'), join(outside, 'agents'));
    writeFileSync(join(b.claude, 'settings.json'), JSON.stringify({ autoMemoryDirectory: outside }));
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    await memory.run();
    expect(memory.moved()).toBe(true);
    expect(JSON.stringify(api.asked)).not.toContain('SECRET');
    expect(JSON.stringify([...api.notes.values()])).not.toContain('SECRET');
    expect(existsSync(join(b.memoryHome, 'notes', 'key.md'))).toBe(false);
    expect(existsSync(join(b.backup, 'key.md'))).toBe(false);
  });

  test('a file swapped for a link after the folder was listed is not read through the link', async () => {
    const b = made();
    const secret = join(b.dir, 'secret.txt');
    writeFileSync(secret, 'SECRET');
    const outside = join(b.dir, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'note.md'), 'SECRET IN A FOLDER');
    oldNote(b, 'swap.md', 'plain');
    oldNote(b, 'sub/note.md', 'plain');
    const walk = await walkOld(b.oldFolder);
    expect(walk.files.map((f) => f.path).sort()).toEqual(['sub/note.md', 'swap.md']);
    rmSync(join(b.oldFolder, 'swap.md'));
    symlinkSync(secret, join(b.oldFolder, 'swap.md'));
    rmSync(join(b.oldFolder, 'sub'), { recursive: true });
    symlinkSync(outside, join(b.oldFolder, 'sub'));
    expect([...(await readOld(b.oldFolder, walk.files)).keys()]).toEqual([]);
  });

  test('nothing that did not move is deleted: deep files, links and refused notes go to memory-not-moved, by their path', async () => {
    const b = made();
    oldMemory(b);
    const deep = 'a/b/c/d/e/f/g/h/i/deep.md';
    oldNote(b, deep, 'nine folders down');
    const outside = join(b.dir, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'kept.md'), 'outside the folder');
    symlinkSync(outside, join(b.oldFolder, 'linked'));
    symlinkSync(join(b.oldFolder, 'MEMORY.md'), join(b.oldFolder, 'pointer.md'));
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    await memory.run();
    expect(memory.moved()).toBe(true);
    const kept = join(b.home, 'memory-not-moved');
    expect(readFileSync(join(kept, ...deep.split('/')), 'utf8')).toBe('nine folders down');
    expect(lstatSync(join(kept, 'linked')).isSymbolicLink()).toBe(true);
    expect(lstatSync(join(kept, 'pointer.md')).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(kept, 'big.md'), 'utf8')).toBe(BIG);
    expect(existsSync(join(kept, 'MEMORY.md'))).toBe(false);
    expect(existsSync(b.oldFolder)).toBe(false);
    expect(readFileSync(join(outside, 'kept.md'), 'utf8')).toBe('outside the folder');
    expect(readFileSync(join(b.backup, ...deep.split('/')), 'utf8')).toBe('nine folders down');
  });
});

describe('a move never runs twice and never waits on the agent', () => {
  test('a FIFO in the folder is not read, does not stop the move, and is put away as not moved', async () => {
    const b = made();
    oldMemory(b);
    expect(spawnSync('/usr/bin/mkfifo', [join(b.oldFolder, 'pipe.md')]).status).toBe(0);
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    let ticks = 0;
    const timer = setInterval(() => { ticks += 1; }, 2);
    try {
      expect(await memory.move.run()).toBe(true);
    } finally {
      clearInterval(timer);
    }
    expect(ticks).toBeGreaterThan(0);
    expect(lstatSync(join(b.home, 'memory-not-moved', 'pipe.md')).isFIFO()).toBe(true);
    expect(existsSync(b.oldFolder)).toBe(false);
  });

  test('a second run or cleanup while one is in flight does nothing', async () => {
    const b = made();
    oldMemory(b);
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    const first = memory.move.run();
    expect(await memory.move.run()).toBe(false);
    await memory.move.finish();
    expect(await first).toBe(true);
    expect(imports(api)).toHaveLength(1);
  });
});

describe('names Metro cannot use', () => {
  test('stay in the old folder, which is kept for them; the cleanup finishes and says so once', async () => {
    const b = made();
    oldMemory(b);
    oldNote(b, 'tab\tname.md', 'kept where it is');
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    await memory.run();
    expect(memory.moved()).toBe(true);
    const record = JSON.parse(readFileSync(join(b.agents, 'memory-move.json'), 'utf8')) as { cleaned: boolean };
    expect(record.cleaned).toBe(true);
    expect(readFileSync(join(b.oldFolder, 'tab\tname.md'), 'utf8')).toBe('kept where it is');
    expect(existsSync(join(b.oldFolder, 'MEMORY.md'))).toBe(false);
    expect(existsSync(join(b.oldFolder, 'entities', 'people', 'ada.md'))).toBe(false);
    expect(readFileSync(join(b.home, 'memory-not-moved', 'big.md'), 'utf8')).toBe(BIG);
    await memory.move.finish();
    expect(readFileSync(join(b.oldFolder, 'tab\tname.md'), 'utf8')).toBe('kept where it is');
  });

  test.skipIf(process.platform === 'darwin')('a name that is not UTF-8 is left in place too', async () => {
    const b = made();
    oldMemory(b);
    const raw = Buffer.concat([Buffer.from(`${b.oldFolder}/bad`), Buffer.from([0xff]), Buffer.from('.md')]);
    writeFileSync(raw, 'not utf-8 named');
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.copy.sync();
    await memory.run();
    expect(memory.moved()).toBe(true);
    expect((JSON.parse(readFileSync(join(b.agents, 'memory-move.json'), 'utf8')) as { cleaned: boolean }).cleaned).toBe(true);
    expect(readFileSync(raw, 'utf8')).toBe('not utf-8 named');
  });

  test('a path that would leave Metro\'s folder is never written', () => {
    expect(() => within('/var/lib/metro/.metro/memory-before-move', '../agents/agent-key.json')).toThrow(TooLarge);
    expect(() => within('/var/lib/metro/.metro/memory-before-move', 'a/../../x')).toThrow(TooLarge);
    expect(within('/m', 'a/b.md')).toBe('/m/a/b.md');
  });
});

describe('what the move waits for', () => {
  test('a running memory routine or chat, and takes the routine lock while it moves', async () => {
    const b = made();
    const api = new FakeMemoryApi();
    const lock = join(b.home, '.metro', 'memory-routine.lock');
    mkdirSync(join(b.home, '.metro'), { recursive: true });
    writeFileSync(lock, String(process.ppid));
    const memory = memoryFor(b, api);
    expect(await memory.claim()).toBe(false);
    writeFileSync(lock, String(2 ** 22 + 7));
    expect(await memory.claim()).toBe(true);
    expect(readFileSync(lock, 'utf8')).toBe(String(process.pid));
    await memory.release();
    expect(existsSync(lock)).toBe(false);
    let chats = 1;
    const busy = memoryFor(b, api, { chats: () => chats });
    expect(await busy.claim()).toBe(false);
    chats = 0;
    expect(await busy.claim()).toBe(true);
    await busy.release();
  });

  test('nothing moves before the agent is enrolled, or before api.metro.box answered once', async () => {
    const b = made();
    oldMemory(b);
    const api = new FakeMemoryApi();
    expect(memoryFor(b, api, { key: null }).wanted()).toBe(false);
    const memory = memoryFor(b, api);
    expect(memory.wanted()).toBe(false);
    await memory.copy.sync();
    expect(memory.wanted()).toBe(true);
  });
});
