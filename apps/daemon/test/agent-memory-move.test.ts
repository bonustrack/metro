import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
    expect(memory.wanted(false)).toBe(true);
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
    expect(memory.wanted(false)).toBe(false);
  });

  test('when api.metro.box is down the agent keeps its folder, and the move waits for an answer and a pause before a restart', async () => {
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
    expect(memory.wanted(false)).toBe(false);
    now += 1_000;
    api.fail = null;
    await memory.copy.sync();
    expect(memory.wanted(false)).toBe(true);
    expect(memory.wanted(true)).toBe(false);
    now += 30 * 60_000;
    expect(memory.wanted(true)).toBe(true);
    await memory.run();
    expect(memory.moved()).toBe(true);
  });

  test('after five failed moves a running session is no longer restarted for it; a start still tries', async () => {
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
      api.fail = { status: 500, body: { error: 'broken' } };
      await memory.run();
    }
    api.fail = null;
    now += 7 * 60 * 60_000;
    await memory.copy.sync();
    expect(memory.wanted(true)).toBe(false);
    expect(memory.wanted(false)).toBe(true);
    await memory.run();
    expect(memory.moved()).toBe(true);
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
      const aside = readdirSync(join(b.backup, '..')).filter((name) => name.startsWith('memory-before-move-'));
      expect(aside).toHaveLength(1);
      expect(readFileSync(join(b.backup, '..', aside[0] ?? '', 'older-move.md'), 'utf8')).toBe('kept from an earlier snapshot');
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

  test('a custom autoMemoryDirectory is imported and left where it is', async () => {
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
    expect(memory.project()).toBeNull();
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
    expect(restarted.wanted(false)).toBe(false);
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

describe('what the move waits for', () => {
  test('a running memory routine or chat, and takes the routine lock while it moves', () => {
    const b = made();
    const api = new FakeMemoryApi();
    const lock = join(b.home, '.metro', 'memory-routine.lock');
    mkdirSync(join(b.home, '.metro'), { recursive: true });
    writeFileSync(lock, String(process.ppid));
    const memory = memoryFor(b, api);
    expect(memory.claim()).toBe(false);
    writeFileSync(lock, String(2 ** 22 + 7));
    expect(memory.claim()).toBe(true);
    expect(readFileSync(lock, 'utf8')).toBe(String(process.pid));
    memory.release();
    expect(existsSync(lock)).toBe(false);
    let chats = 1;
    const busy = memoryFor(b, api, { chats: () => chats });
    expect(busy.claim()).toBe(false);
    chats = 0;
    expect(busy.claim()).toBe(true);
    busy.release();
  });

  test('nothing moves before the agent is enrolled, or before api.metro.box answered once', async () => {
    const b = made();
    oldMemory(b);
    const api = new FakeMemoryApi();
    expect(memoryFor(b, api, { key: null }).wanted(false)).toBe(false);
    const memory = memoryFor(b, api);
    expect(memory.wanted(false)).toBe(false);
    await memory.copy.sync();
    expect(memory.wanted(false)).toBe(true);
  });
});
