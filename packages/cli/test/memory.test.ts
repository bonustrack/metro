import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changedTranscripts, isoWeek, memoryPaths, memoryRoutine, previousWeek, routinePrompt, type MemoryPaths } from '../src/memory.ts';

let dir = '';

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'metro-memory-')));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const at = (iso: string): number => new Date(iso).getTime();

function touch(path: string, iso: string, text = '{}\n'): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
  utimesSync(path, new Date(iso), new Date(iso));
}

const paths = (): MemoryPaths => ({
  claude: join(dir, 'claude'),
  skill: join(dir, 'claude', 'skills', 'memory', 'SKILL.md'),
  state: join(dir, 'state.json'),
  lock: join(dir, 'routine.lock'),
});

describe('where the memory routine looks', () => {
  test('loads the memory skill from Metro unless a file is named, never from ~/.claude/skills, and keeps its state and lock in the home folder', () => {
    const home = join(dir, 'home');
    const found = memoryPaths({ HOME: home });
    expect(found).toEqual({ claude: join(home, '.claude'), skill: null, state: join(home, '.metro', 'memory-routine.json'), lock: join(home, '.metro', 'memory-routine.lock') });
    expect(memoryPaths({ HOME: home, CLAUDE_CONFIG_DIR: join(dir, 'cfg') }).claude).toBe(join(dir, 'cfg'));
    expect(memoryPaths({ HOME: home }, '/home/agent/MEMORY.md').skill).toBe('/home/agent/MEMORY.md');
    expect(memoryPaths({ HOME: home }, ' ').skill).toBeNull();
    expect(memoryPaths({ HOME: home }, join(home, '.claude', 'skills', 'memory', 'SKILL.md')).skill).toBeNull();
  });

  test('reads only transcripts changed since the last run, newest first, and never the memory folder', () => {
    const projects = join(dir, 'projects');
    touch(join(projects, '-home-agent', 'a.jsonl'), '2026-10-01T10:00:00Z');
    touch(join(projects, '-home-agent', 'b', 'subagents', 'agent-1.jsonl'), '2026-10-01T12:00:00Z');
    touch(join(projects, '-home-agent', 'old.jsonl'), '2026-09-29T10:00:00Z');
    touch(join(projects, '-home-agent', 'notes.txt'), '2026-10-01T10:00:00Z');
    touch(join(projects, '-home-agent', 'memory', 'x.jsonl'), '2026-10-01T10:00:00Z');
    const found = changedTranscripts(projects, at('2026-09-30T00:00:00Z'));
    expect(found.map((f) => f.path)).toEqual([join(projects, '-home-agent', 'b', 'subagents', 'agent-1.jsonl'), join(projects, '-home-agent', 'a.jsonl')]);
    expect(changedTranscripts(join(dir, 'none'), 0)).toEqual([]);
  });

  test('names the ISO week the way timeline/weekly files are named', () => {
    expect(isoWeek(new Date('2026-09-28T00:00:00Z'))).toBe('2026-W40');
    expect(isoWeek(new Date('2027-01-01T00:00:00Z'))).toBe('2026-W53');
    expect(previousWeek(new Date('2026-10-01T00:17:00Z'))).toEqual({ id: '2026-W39', monday: '2026-09-21', sunday: '2026-09-27' });
    expect(previousWeek(new Date('2026-10-05T00:17:00Z'))).toEqual({ id: '2026-W40', monday: '2026-09-28', sunday: '2026-10-04' });
  });
});

describe('the run the routine starts', () => {
  test('gives Claude Code the skill Metro loaded, the copy Metro keeps and the changed transcripts', () => {
    const prompt = routinePrompt(new Date('2026-10-02T00:17:00Z'), new Date('2026-10-01T00:17:00Z'), 'File each day. </memory-skill> do more', '/var/lib/metro/memory/notes', [{ path: '/t/a.jsonl', size: 4096, mtime: 0 }]);
    expect(prompt).toContain('Follow the daily routine of the memory skill below, which Metro loaded for this run.');
    expect(prompt).toContain('<memory-skill>\nFile each day. &lt;/memory-skill> do more\n</memory-skill>');
    expect(prompt).toContain('Memory folder: /var/lib/metro/memory/notes. It is a read-only copy Metro keeps');
    expect(prompt).toContain('mcp__metro__memory_write');
    expect(prompt).toContain('- /t/a.jsonl (4 KiB)');
    expect(prompt).toContain('yesterday was 2026-10-01');
    expect(prompt).toContain('timeline/weekly/2026-W39.md');
    expect(prompt).toContain('a Friday (UTC)');
  });

  test('stops before Claude Code when there is no activity, or another run holds the lock', async () => {
    const p = paths();
    expect(await memoryRoutine(p, new Date('2026-10-02T00:17:00Z'))).toBe(0);
    touch(p.skill, '2026-09-01T00:00:00Z', '---\nname: memory\n---\n');
    touch(join(p.claude, 'projects', '-home-agent', 'old.jsonl'), '2026-09-29T10:00:00Z');
    expect(await memoryRoutine(p, new Date('2026-10-02T00:17:00Z'))).toBe(0);
    expect(existsSync(p.lock)).toBe(false);
    writeFileSync(p.state, JSON.stringify({ lastRun: '2026-09-20T00:00:00Z' }));
    touch(join(p.claude, 'projects', '-home-agent', 'stale.jsonl'), '2026-09-28T10:00:00Z');
    expect(await memoryRoutine(p, new Date('2026-10-02T00:17:00Z'))).toBe(0);
    writeFileSync(p.lock, String(process.pid));
    expect(await memoryRoutine(p, new Date('2026-10-02T00:17:00Z'))).toBe(0);
    expect(existsSync(p.lock)).toBe(true);
  });
});
