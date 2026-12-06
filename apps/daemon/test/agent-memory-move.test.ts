import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startAgentMemory, stopAgentMemory } from '../src/agent-memory/agent-memory.ts';
import { TREE_SCRIPT, treeStateAsAgent } from '../src/agent-user/agent-async.ts';
import { claudeSetupStatus } from '../src/claude/setup.ts';
import { enrolledKey } from './org-models-fixture.ts';
import { FakeMemoryApi, memoryBox, memoryDeps, memoryFor, type MemoryBox } from './agent-memory-helper.ts';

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

const record = (b: MemoryBox): Record<string, unknown> => JSON.parse(readFileSync(join(b.agents, 'memory-move.json'), 'utf8')) as Record<string, unknown>;
const writeMoved = (b: MemoryBox, extra: Record<string, unknown> = {}): void => {
  writeFileSync(join(b.agents, 'memory-move.json'), JSON.stringify({ version: 1, moved: true, movedAt: 1, folder: null, ...extra }));
};

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i += 1) await Bun.sleep(10);
}

describe('a new box gets its memory on Metro', () => {
  test('sets it up with an empty import once enrolled, says so once, and asks again only for a new enrollment', async () => {
    const b = made();
    const api = new FakeMemoryApi();
    let key = enrolledKey();
    let told = 0;
    const memory = memoryFor(b, api, { key: () => key, onMoved: () => { told += 1; } });
    expect(memory.moved()).toBe(false);
    await memory.care();
    expect(api.imports()).toEqual([{ notes: [] }]);
    expect(memory.moved()).toBe(true);
    expect(told).toBe(1);
    expect(record(b)).toMatchObject({ version: 1, moved: true, folder: null });
    expect(memory.project()).toBe(b.project);
    expect(memory.oldFolder()).toBeNull();
    await memory.care();
    expect(api.imports()).toHaveLength(1);
    key = enrolledKey();
    await memory.care();
    expect(api.imports()).toHaveLength(2);
    expect(told).toBe(1);
  });

  test('a box for an agent whose memory Metro already keeps gets the kept answer and sends no note', async () => {
    const b = made();
    const api = new FakeMemoryApi();
    api.imported = { imported: 12, refused: [] };
    const memory = memoryFor(b, api);
    await memory.care();
    expect(memory.moved()).toBe(true);
    expect(api.imports()).toEqual([{ notes: [] }]);
    expect(api.imported).toEqual({ imported: 12, refused: [] });
  });

  test('nothing is asked before the agent is enrolled, and a failed set up is tried again after ten minutes, not before', async () => {
    const b = made();
    const api = new FakeMemoryApi();
    await memoryFor(b, api, { key: () => null }).care();
    expect(api.asked).toEqual([]);
    let now = 1_000_000;
    const memory = memoryFor(b, api, { now: () => now });
    api.fail = { status: 503, body: { error: 'down' } };
    await memory.care();
    expect(api.imports()).toHaveLength(1);
    expect(memory.moved()).toBe(false);
    api.fail = null;
    now += 9 * 60_000;
    await memory.care();
    expect(api.imports()).toHaveLength(1);
    now += 60_000;
    await memory.care();
    expect(api.imports()).toHaveLength(2);
    expect(memory.moved()).toBe(true);
  });

  test('a box that moved before checks once at start, so an agent row that was replaced gets its memory set up again', async () => {
    const b = made();
    writeMoved(b, { project: '-home-agent', cleaned: true });
    const api = new FakeMemoryApi();
    let told = 0;
    const memory = memoryFor(b, api, { onMoved: () => { told += 1; } });
    expect(memory.moved()).toBe(true);
    await memory.care();
    await memory.care();
    expect(api.imports()).toEqual([{ notes: [] }]);
    expect(api.keeps).toBe(true);
    expect(told).toBe(0);
    expect(record(b)).toMatchObject({ project: '-home-agent', cleaned: true });
  });
});

const oldFolder = (b: MemoryBox): string => join(b.claude, 'projects', b.project, 'memory');

function oldNote(folder: string, path: string, text: string): void {
  const file = join(folder, ...path.split('/'));
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text);
}

describe('a box that never moved its old memory folder', () => {
  test('sets up nothing while the folder holds a note, and checks again after ten minutes', async () => {
    const b = made();
    oldNote(oldFolder(b), 'people/ada.md', '# Ada\n');
    const api = new FakeMemoryApi();
    let now = 1_000_000;
    const memory = memoryFor(b, api, { now: () => now });
    await memory.care();
    expect(api.asked).toEqual([]);
    expect(memory.moved()).toBe(false);
    expect(memory.held()).toBe(true);
    now += 10 * 60_000;
    await memory.care();
    expect(api.asked).toEqual([]);
    rmSync(oldFolder(b), { recursive: true });
    now += 10 * 60_000;
    await memory.care();
    expect(api.imports()).toEqual([{ notes: [] }]);
    expect(memory.moved()).toBe(true);
    expect(memory.held()).toBe(false);
  });

  test("the page learns it from the box's setup", async () => {
    const b = made();
    oldNote(oldFolder(b), 'MEMORY.md', '- index\n');
    const memory = startAgentMemory(memoryDeps(b, new FakeMemoryApi()), 3_600_000);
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
    expect(api.asked).toEqual([]);
    expect(memory.held()).toBe(true);
    rmSync(custom, { recursive: true });
    const again = memoryFor(b, api);
    await again.care();
    expect(api.imports()).toEqual([{ notes: [] }]);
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
    expect(api.asked).toEqual([]);
    expect(memory.held()).toBe(true);
  });

  test('a box that moved before never holds, whatever is left in the old folder', async () => {
    const b = made();
    oldNote(oldFolder(b), 'odd\tname.md', 'left behind by the move');
    writeMoved(b, { folder: oldFolder(b) });
    const api = new FakeMemoryApi();
    const memory = memoryFor(b, api);
    await memory.care();
    expect(api.imports()).toEqual([{ notes: [] }]);
    expect(memory.held()).toBe(false);
    expect(memory.oldFolder()).toBe(oldFolder(b));
  });
});

describe('the old memory folder is checked without following a link', () => {
  const runScript = (path: string): number | null => spawnSync('/bin/sh', ['-c', `PATH=/usr/bin:/bin; export PATH\n${TREE_SCRIPT}`, 'metro', path]).status;

  test('absent, empty folders, a file deep inside, a link inside or a link instead of the folder, as the agent and here', async () => {
    const b = made();
    const root = join(b.dir, 'old');
    const cases: [() => void, number, string][] = [
      [() => undefined, 3, 'absent'],
      [() => { mkdirSync(join(root, 'a', 'b'), { recursive: true }); }, 0, 'empty'],
      [() => { symlinkSync('/etc/hosts', join(root, 'a', 'link.md')); }, 4, 'holds'],
    ];
    for (const [make, status, state] of cases) {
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
