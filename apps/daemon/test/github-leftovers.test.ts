import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { log } from '@metro-labs/core/log';
import { githubSkillsDir, removeGitHubSkillsLeftovers } from '../src/claude/github-leftovers.ts';

const LEFTOVERS = ['github-skills.json', 'github-skills.json.tmp-4242'];

const KEPT = [
  'agent.json',
  'org-skills.json',
  'skills-imported.json',
  'github-skills.json.bak',
  'github-skills.json.tmp-abc',
  'old-github-skills.json',
  'github-skills.jsonx',
];

const STORED = JSON.stringify({ source: { repository: 'example/skills', ref: 'main', folder: 'skills', token: `github_pat_${'x'.repeat(30)}` }, prepared: null });

let root = '';
let dir = '';
let claude = '';
let github = '';
let previous: string | undefined;

const names = (): string[] => readdirSync(dir).sort();

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'metro-github-leftovers-'));
  dir = join(root, 'agents');
  claude = join(root, 'home', '.claude');
  github = join(claude, 'metro-github');
  mkdirSync(dir);
  previous = process.env.METRO_CLAUDE_DIR;
});

afterEach(() => {
  if (previous === undefined) delete process.env.METRO_CLAUDE_DIR;
  else process.env.METRO_CLAUDE_DIR = previous;
  rmSync(root, { recursive: true, force: true });
});

describe('the boot cleanup of the old GitHub skill source', () => {
  test('the stored source with its token and its temp file go, in one info line', () => {
    for (const name of LEFTOVERS) writeFileSync(join(dir, name), STORED);
    const info = spyOn(log, 'info');
    try {
      expect(removeGitHubSkillsLeftovers(dir, null)).toBe(LEFTOVERS.length);
      expect(names()).toEqual([]);
      const lines = info.mock.calls.filter((call) => String(call[1]).startsWith('github-skills: removed'));
      expect(lines).toEqual([[{ removed: LEFTOVERS.length }, 'github-skills: removed the files of the old GitHub skill source of this box']]);
    } finally {
      info.mockRestore();
    }
  });

  test('the folder the agent loaded the GitHub skills from goes with everything in it, and nothing next to it', () => {
    const release = join(github, 'releases', 'a'.repeat(64), 'skills', 'team-example');
    mkdirSync(release, { recursive: true });
    writeFileSync(join(release, 'SKILL.md'), '---\nname: team-example\n---\n');
    mkdirSync(join(github, '.claude'), { recursive: true });
    symlinkSync('../releases', join(github, '.claude', 'skills'));
    writeFileSync(join(github, 'pending.json'), '{}');
    mkdirSync(join(claude, 'metro-skills'), { recursive: true });
    mkdirSync(join(claude, 'skills', 'metro'), { recursive: true });
    expect(removeGitHubSkillsLeftovers(dir, github)).toBe(1);
    expect(existsSync(github)).toBe(false);
    expect(readdirSync(claude).sort()).toEqual(['metro-skills', 'skills']);
    expect(removeGitHubSkillsLeftovers(dir, github)).toBe(0);
  });

  test('without an agent user the folder is the one under the Claude folder Metro reads', () => {
    process.env.METRO_CLAUDE_DIR = claude;
    expect(githubSkillsDir()).toBe(github);
    mkdirSync(join(github, 'releases'), { recursive: true });
    writeFileSync(join(dir, 'github-skills.json'), STORED);
    expect(removeGitHubSkillsLeftovers(dir)).toBe(2);
    expect(existsSync(github)).toBe(false);
    expect(names()).toEqual([]);
  });

  test('every other file stays, byte for byte', () => {
    for (const name of [...LEFTOVERS, ...KEPT]) writeFileSync(join(dir, name), `content of ${name}`);
    mkdirSync(join(dir, 'nested'));
    writeFileSync(join(dir, 'nested', 'github-skills.json'), 'nested');
    expect(removeGitHubSkillsLeftovers(dir, null)).toBe(LEFTOVERS.length);
    expect(names()).toEqual([...KEPT, 'nested'].sort());
    for (const name of KEPT) expect(readFileSync(join(dir, name), 'utf8')).toBe(`content of ${name}`);
    expect(readFileSync(join(dir, 'nested', 'github-skills.json'), 'utf8')).toBe('nested');
  });

  test('a symlink or a folder with a leftover name is left alone with a warning, and its target is never touched', () => {
    const target = join(root, 'elsewhere.json');
    writeFileSync(target, 'not metro');
    symlinkSync(target, join(dir, 'github-skills.json'));
    mkdirSync(join(dir, 'github-skills.json.tmp-7'));
    writeFileSync(join(dir, 'github-skills.json.tmp-8'), STORED);
    const warn = spyOn(log, 'warn');
    try {
      expect(removeGitHubSkillsLeftovers(dir, null)).toBe(1);
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
    expect(lstatSync(join(dir, 'github-skills.json')).isSymbolicLink()).toBe(true);
    expect(lstatSync(join(dir, 'github-skills.json.tmp-7')).isDirectory()).toBe(true);
    expect(readFileSync(target, 'utf8')).toBe('not metro');
    expect(existsSync(join(dir, 'github-skills.json.tmp-8'))).toBe(false);
  });

  test('missing folders are fine and log no warning, and running it again removes nothing more', () => {
    const warn = spyOn(log, 'warn');
    try {
      expect(removeGitHubSkillsLeftovers(join(root, 'absent'), join(root, 'absent-github'))).toBe(0);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
    for (const name of [...LEFTOVERS, ...KEPT]) writeFileSync(join(dir, name), '{}');
    expect(removeGitHubSkillsLeftovers(dir, null)).toBe(LEFTOVERS.length);
    const after = names();
    expect(removeGitHubSkillsLeftovers(dir, null)).toBe(0);
    expect(names()).toEqual(after);
  });
});
