import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { symlinkSync } from 'node:fs';
import { memoryCopyEnv, startAgentMemory, stopAgentMemory } from '../src/agent-memory/agent-memory.ts';
import { NOT_MOVED_YET } from '../src/agent-memory/changes.ts';
import { OLD_MEMORY_LEFT } from '../src/agent-memory/old-memory.ts';
import { claudeSetupStatus } from '../src/claude/setup.ts';
import { FakeMemoryApi, KEY, memoryBox, memoryFor, type MemoryBox } from './agent-memory-helper.ts';
import { OWNER } from './org-models-fixture.ts';

const boxes: MemoryBox[] = [];
afterEach(() => {
  stopAgentMemory();
  for (const b of boxes.splice(0)) rmSync(b.dir, { recursive: true, force: true });
});
const made = (): MemoryBox => {
  const b = memoryBox();
  boxes.push(b);
  return b;
};

const imports = (api: FakeMemoryApi): Record<string, unknown>[] => api.asked.filter((ask) => ask.name === 'import').map((ask) => ask.body);
const record = (b: MemoryBox): Record<string, unknown> => JSON.parse(readFileSync(join(b.agents, 'memory-move.json'), 'utf8')) as Record<string, unknown>;
const copied = (b: MemoryBox, path: string): string => readFileSync(join(b.memoryHome, 'notes', ...path.split('/')), 'utf8');

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i += 1) await Bun.sleep(10);
}

function movedApi(): FakeMemoryApi {
  const api = new FakeMemoryApi();
  api.moved = true;
  api.imported = { imported: 0, refused: [] };
  return api;
}

describe('a new box gets its memory on Metro', () => {
  test('imports its empty copy once enrolled, so the memory tools work at once, and says so once', async () => {
    const b = made();
    const api = new FakeMemoryApi();
    let told = 0;
    const memory = memoryFor(b, api, { onMoved: () => { told += 1; } });
    expect(memory.moved()).toBe(false);
    await memory.care();
    expect(imports(api)).toEqual([{ notes: [] }]);
    expect(api.moved).toBe(true);
    expect(memory.moved()).toBe(true);
    expect(told).toBe(1);
    expect(record(b)).toMatchObject({ version: 1, moved: true, folder: null });
    expect(memory.project()).toBe(b.project);
    expect(memory.copyDir()).toBe(join(b.memoryHome, 'notes'));
    expect(memory.oldFolder()).toBeNull();
    const written = await memory.change('memory_write', { path: 'MEMORY.md', text: '- first\n' }, 'agent');
    expect(written.error).toBe(false);
    expect(copied(b, 'MEMORY.md')).toBe('- first\n');
    await memory.care();
    expect(imports(api)).toHaveLength(1);
    expect(told).toBe(1);
  });

  test('a box for an agent whose memory Metro already keeps loads it and imports nothing', async () => {
    const b = made();
    const api = movedApi();
    api.put('entities/people/ada.md', '# Ada\n');
    const memory = memoryFor(b, api);
    await memory.care();
    expect(memory.moved()).toBe(true);
    expect(imports(api)).toEqual([]);
    expect(copied(b, 'entities/people/ada.md')).toBe('# Ada\n');
  });

  test('nothing is asked before the agent is enrolled, and a failed import is tried again after ten minutes, not before', async () => {
    const b = made();
    const api = new FakeMemoryApi();
    const unenrolled = memoryFor(b, api, { key: null });
    await unenrolled.care();
    expect(api.asked).toEqual([]);
    expect(unenrolled.moved()).toBe(false);
    let now = 1_000_000;
    const memory = memoryFor(b, api, { now: () => now });
    api.fail = { status: 503, body: { error: 'down' } };
    api.failOn = 'import';
    await memory.care();
    expect(imports(api)).toHaveLength(1);
    expect(memory.moved()).toBe(false);
    expect(existsSync(join(b.agents, 'memory-move.json'))).toBe(false);
    api.fail = null;
    now += 9 * 60_000;
    await memory.care();
    expect(imports(api)).toHaveLength(1);
    now += 60_000;
    await memory.care();
    expect(imports(api)).toHaveLength(2);
    expect(memory.moved()).toBe(true);
  });

  test('the session gets the copy only once Metro set the memory up, and the copy folder exists from the start', async () => {
    const b = made();
    expect(memoryCopyEnv()).toEqual({ METRO_MEMORY_COPY: '' });
    const memory = startAgentMemory({ owner: () => OWNER, key: () => KEY, api: new FakeMemoryApi().api, agents: b.agents, claude: b.claude, home: b.home, memoryHome: b.memoryHome, spacingMs: 0 }, 3_600_000);
    expect(statSync(join(b.memoryHome, 'notes')).mode & 0o777).toBe(0o755);
    await until(() => memory.moved());
    expect(memoryCopyEnv()).toEqual({ METRO_MEMORY_COPY: join(b.memoryHome, 'notes') });
  });
});

const oldFolder = (b: MemoryBox): string => join(b.claude, 'projects', b.project, 'memory');

function oldNote(folder: string, path: string, text: string): void {
  const file = join(folder, ...path.split('/'));
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text);
}

describe('a box that never moved its old memory folder', () => {
  test('imports nothing while the folder holds a note, says so to the tools and the page, and checks again after ten minutes', async () => {
    const b = made();
    oldNote(oldFolder(b), 'people/ada.md', '# Ada\n');
    const api = new FakeMemoryApi();
    let now = 1_000_000;
    const memory = memoryFor(b, api, { now: () => now });
    await memory.care();
    expect(imports(api)).toEqual([]);
    expect(api.moved).toBe(false);
    expect(memory.moved()).toBe(false);
    expect(memory.held()).toBe(true);
    expect(await memory.change('memory_write', { path: 'a.md', text: 'x' }, 'agent')).toEqual({ error: true, text: OLD_MEMORY_LEFT });
    now += 10 * 60_000;
    await memory.care();
    expect(imports(api)).toEqual([]);
    rmSync(oldFolder(b), { recursive: true });
    now += 10 * 60_000;
    await memory.care();
    expect(imports(api)).toEqual([{ notes: [] }]);
    expect(memory.moved()).toBe(true);
    expect(memory.held()).toBe(false);
  });

  test("the page learns it from the box's setup", async () => {
    const b = made();
    oldNote(oldFolder(b), 'MEMORY.md', '- index\n');
    const memory = startAgentMemory({ owner: () => OWNER, key: () => KEY, api: new FakeMemoryApi().api, agents: b.agents, claude: b.claude, home: b.home, memoryHome: b.memoryHome, spacingMs: 0 }, 3_600_000);
    await until(() => memory.held());
    expect(claudeSetupStatus({ dir: b.claude, agents: b.agents }).memoryHeld).toBe(true);
  });

  test('a custom autoMemoryDirectory with a note holds too; folders with no file in them, like the routine made, do not', async () => {
    const b = made();
    for (const folder of ['entities/people', 'timeline/daily']) mkdirSync(join(oldFolder(b), folder), { recursive: true });
    const custom = join(b.home, 'notes');
    oldNote(custom, 'x.md', 'x');
    writeFileSync(join(b.claude, 'settings.json'), JSON.stringify({ autoMemoryDirectory: '~/notes' }));
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.care();
    expect(imports(api)).toEqual([]);
    expect(memory.held()).toBe(true);
    rmSync(custom, { recursive: true });
    const again = memoryFor(b, api);
    await again.care();
    expect(imports(api)).toEqual([{ notes: [] }]);
    expect(again.moved()).toBe(true);
  });

  test('a link where the old folder should be holds, since Metro follows no link', async () => {
    const b = made();
    const elsewhere = join(b.dir, 'elsewhere');
    mkdirSync(elsewhere, { recursive: true });
    mkdirSync(join(oldFolder(b), '..'), { recursive: true });
    symlinkSync(elsewhere, oldFolder(b));
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.care();
    expect(imports(api)).toEqual([]);
    expect(memory.held()).toBe(true);
  });

  test('a box that moved before keeps importing its copy when api.metro.box lost the memory, whatever is left in the old folder', async () => {
    const b = made();
    oldNote(oldFolder(b), 'odd\tname.md', 'left behind by the move');
    writeFileSync(join(b.agents, 'memory-move.json'), JSON.stringify({ version: 1, moved: true, movedAt: 1, folder: oldFolder(b) }));
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.care();
    expect(imports(api)).toEqual([{ notes: [] }]);
    expect(memory.held()).toBe(false);
  });

  test('before any check the tools say only that the memory is not set up', async () => {
    const memory = memoryFor(made(), new FakeMemoryApi(), { key: null });
    expect(await memory.change('memory_write', { path: 'a.md', text: 'x' }, 'agent')).toEqual({ error: true, text: NOT_MOVED_YET });
  });
});

describe('a box whose memory already moved', () => {
  test('a record an earlier version wrote still reads as moved, with its old folder for the routine', async () => {
    const b = made();
    writeFileSync(join(b.agents, 'memory-move.json'), JSON.stringify({ version: 1, moved: true, movedAt: 1, project: '-home-agent', folder: '/home/agent/.claude/projects/-home-agent/memory', removable: true, snapshotAt: 1, answer: { imported: 3, refused: [] }, refusedAfter: [], cleaned: true }));
    const api = movedApi();
    const memory = memoryFor(b, api);
    expect(memory.moved()).toBe(true);
    expect(memory.oldFolder()).toBe('/home/agent/.claude/projects/-home-agent/memory');
    expect(memory.project()).toBe(b.project);
    await memory.care();
    expect(imports(api)).toEqual([]);
    expect(record(b)).toMatchObject({ project: '-home-agent', cleaned: true });
  });

  test('an agent moved to another organization keeps its copy and never imports again', async () => {
    const b = made();
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.care();
    await memory.change('memory_write', { path: 'MEMORY.md', text: '- [Ada](entities/people/ada.md)\n' }, 'agent');
    api.fail = { status: 401, body: { error: 'This agent is not enrolled.', code: 'agent_key_missing' } };
    const restarted = memoryFor(b, api);
    expect((await restarted.copy.sync()).ok).toBe(false);
    await restarted.care();
    expect(copied(b, 'MEMORY.md')).toBe('- [Ada](entities/people/ada.md)\n');
    expect(restarted.moved()).toBe(true);
    api.fail = null;
    expect(await restarted.copy.sync()).toEqual({ ok: true, moved: true, matches: true });
    await restarted.care();
    expect(imports(api)).toHaveLength(1);
  });

  test('finding no memory on api.metro.box, it imports its copy again, ten minutes after its last import at most', async () => {
    const b = made();
    const api = new FakeMemoryApi();
    let now = 1_000_000;
    const memory = memoryFor(b, api, { now: () => now });
    await memory.care();
    await memory.change('memory_write', { path: 'entities/people/ada.md', text: '# Ada\n' }, 'agent');
    api.notes.clear();
    api.moved = false;
    api.imported = null;
    await memory.care();
    expect(api.moved).toBe(false);
    now += 10 * 60_000;
    await memory.care();
    expect(api.moved).toBe(true);
    expect(memory.moved()).toBe(true);
    expect(imports(api).at(-1)).toEqual({ notes: [{ path: 'entities/people/ada.md', text: '# Ada\n' }] });
    expect(copied(b, 'entities/people/ada.md')).toBe('# Ada\n');
  });
});
