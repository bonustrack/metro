import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { log } from '@metro-labs/core/log';
import { oldCopyHome } from '../src/agent-memory/old-copy.ts';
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

function oldCopy(b: MemoryBox): string {
  const notes = join(b.copyHome, 'notes');
  mkdirSync(join(notes, 'knowledge', 'facts'), { recursive: true });
  mkdirSync(join(b.copyHome, '.staging'), { recursive: true });
  writeFileSync(join(notes, 'MEMORY.md'), '- [Tea](knowledge/facts/tea.md)\n');
  writeFileSync(join(notes, 'knowledge', 'facts', 'tea.md'), '# Tea\n');
  return notes;
}

describe('the read-only copy an older version kept on the box', () => {
  test('is removed once no session started with it runs, only the notes folder, once, with one info line', async () => {
    const b = made();
    const notes = oldCopy(b);
    let unused = false;
    let asked = 0;
    const memory = memoryFor(b, new FakeMemoryApi(), { key: () => null, copyUnused: () => { asked += 1; return Promise.resolve(unused); } });
    const info = spyOn(log, 'info');
    try {
      await memory.care();
      expect(existsSync(join(notes, 'MEMORY.md'))).toBe(true);
      unused = true;
      await memory.care();
      expect(existsSync(notes)).toBe(false);
      expect(existsSync(join(b.copyHome, '.staging'))).toBe(true);
      const said = info.mock.calls.filter((call) => String(call[1]).includes('old memory copy was removed'));
      expect(said).toHaveLength(1);
      expect(JSON.stringify(said)).not.toContain('tea.md');
      await memory.care();
      expect(asked).toBe(2);
    } finally {
      info.mockRestore();
    }
  });

  test('a link inside is removed, never followed', async () => {
    const b = made();
    const notes = oldCopy(b);
    const outside = join(b.dir, 'outside');
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'keep.md'), 'keep');
    symlinkSync(outside, join(notes, 'linked'));
    await memoryFor(b, new FakeMemoryApi(), { key: () => null, copyUnused: () => Promise.resolve(true) }).care();
    expect(existsSync(notes)).toBe(false);
    expect(readFileSync(join(outside, 'keep.md'), 'utf8')).toBe('keep');
  });

  test('a link in place of the copy or of its folder is left alone with a warning, and nothing it points to is touched', async () => {
    const warn = spyOn(log, 'warn');
    try {
      for (const linked of ['notes', 'home']) {
        const b = made();
        const target = join(b.dir, 'target');
        mkdirSync(join(target, 'notes'), { recursive: true });
        writeFileSync(join(target, 'notes', 'keep.md'), 'keep');
        if (linked === 'home') {
          mkdirSync(join(b.copyHome, '..'), { recursive: true });
          symlinkSync(target, b.copyHome);
        } else {
          mkdirSync(b.copyHome, { recursive: true });
          symlinkSync(join(target, 'notes'), join(b.copyHome, 'notes'));
        }
        await memoryFor(b, new FakeMemoryApi(), { key: () => null, copyUnused: () => Promise.resolve(true) }).care();
        expect(readFileSync(join(target, 'notes', 'keep.md'), 'utf8')).toBe('keep');
      }
      expect(warn.mock.calls.filter((call) => String(call[1]).includes('not a plain folder'))).toHaveLength(2);
    } finally {
      warn.mockRestore();
    }
  });

  test('no copy at all is fine and says nothing', async () => {
    const b = made();
    const info = spyOn(log, 'info');
    const warn = spyOn(log, 'warn');
    try {
      await memoryFor(b, new FakeMemoryApi(), { key: () => null, copyUnused: () => Promise.resolve(true) }).care();
      expect([...info.mock.calls, ...warn.mock.calls].filter((call) => String(call[1]).includes('old memory copy'))).toEqual([]);
    } finally {
      info.mockRestore();
      warn.mockRestore();
    }
  });

  test('lives where the older version kept it: METRO_MEMORY_HOME, else next to the agents folder on a box without an agent user', () => {
    const saved = { home: process.env.METRO_MEMORY_HOME, agents: process.env.METRO_AGENTS_DIR };
    try {
      process.env.METRO_MEMORY_HOME = '/srv/memory';
      expect(oldCopyHome()).toBe('/srv/memory');
      delete process.env.METRO_MEMORY_HOME;
      process.env.METRO_AGENTS_DIR = '/x/.metro/agents';
      expect(oldCopyHome()).toBe('/x/.metro/memory');
    } finally {
      if (saved.home === undefined) delete process.env.METRO_MEMORY_HOME;
      else process.env.METRO_MEMORY_HOME = saved.home;
      if (saved.agents === undefined) delete process.env.METRO_AGENTS_DIR;
      else process.env.METRO_AGENTS_DIR = saved.agents;
    }
  });
});
