import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { log } from '@metro-labs/core/log';
import { oldAgentSkillsRoot, oldSkillsHome, removeSkillsLeftovers } from '../src/claude/skills-leftovers.ts';

const SET = 'a'.repeat(64);
const LEFTOVERS = ['org-skills.json', 'org-skills.json.tmp-4242', 'skills-imported.json', 'skills-imported.json.tmp-7'];
const KEPT = ['agent.json', 'github-skills.json.bak', 'org-skills.json.bak', 'org-skills.json.tmp-abc', 'old-skills-imported.json', 'org-skills.jsonx'];
const SKILL = '---\nname: notes\ndescription: Keep notes.\n---\nKeep notes.\n';

let root = '';
let agents = '';
let home = '';
let claude = '';
let agentRoot = '';
const previous = { skills: process.env.METRO_SKILLS_DIR, claude: process.env.METRO_CLAUDE_DIR };

function restore(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function oldDelivery(): void {
  for (const name of LEFTOVERS) writeFileSync(join(agents, name), '{"version":1}');
  mkdirSync(join(home, 'releases', SET, 'report'), { recursive: true });
  writeFileSync(join(home, 'releases', SET, 'report', 'SKILL.md'), SKILL);
  mkdirSync(join(home, 'releases', `.staging-${SET}-42`), { recursive: true });
  mkdirSync(join(agentRoot, 'releases', SET, `visible-${SET}`), { recursive: true });
  mkdirSync(join(agentRoot, '.claude'), { recursive: true });
  symlinkSync(`../releases/${SET}/visible-${SET}`, join(agentRoot, '.claude', 'skills'));
  writeFileSync(join(agentRoot, 'pending.json'), '{}');
  writeFileSync(join(agentRoot, 'status.json'), '{}');
}

function ownSkills(): void {
  mkdirSync(join(claude, 'skills', 'notes'), { recursive: true });
  writeFileSync(join(claude, 'skills', 'notes', 'SKILL.md'), SKILL);
  mkdirSync(join(claude, 'skills', 'metro-skills'), { recursive: true });
  writeFileSync(join(claude, 'skills', 'metro-skills', 'SKILL.md'), SKILL);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'metro-skills-leftovers-'));
  agents = join(root, 'metro', '.metro', 'agents');
  home = join(root, 'metro', 'skills');
  claude = join(root, 'agent', '.claude');
  agentRoot = join(claude, 'metro-skills');
  mkdirSync(agents, { recursive: true });
  mkdirSync(claude, { recursive: true });
});

afterEach(() => {
  restore('METRO_SKILLS_DIR', previous.skills);
  restore('METRO_CLAUDE_DIR', previous.claude);
  rmSync(root, { recursive: true, force: true });
});

describe('the boot cleanup of the old skill delivery', () => {
  test('the state files, the releases and the agent folder go in one info line, and ~/.claude/skills is never touched', () => {
    oldDelivery();
    ownSkills();
    for (const name of KEPT) writeFileSync(join(agents, name), `content of ${name}`);
    const info = spyOn(log, 'info');
    try {
      const removed = removeSkillsLeftovers(agents, home, agentRoot);
      expect([...removed].sort()).toEqual([...LEFTOVERS, join(home, 'releases'), agentRoot].sort());
      const lines = info.mock.calls.filter((call) => String(call[1]).startsWith('skills: removed'));
      expect(lines).toEqual([[{ removed }, 'skills: removed what the old skill delivery left on this box']]);
    } finally {
      info.mockRestore();
    }
    expect(readdirSync(agents).sort()).toEqual([...KEPT].sort());
    for (const name of KEPT) expect(readFileSync(join(agents, name), 'utf8')).toBe(`content of ${name}`);
    expect(existsSync(home)).toBe(false);
    expect(readdirSync(claude).sort()).toEqual(['skills']);
    expect(readdirSync(join(claude, 'skills')).sort()).toEqual(['metro-skills', 'notes']);
    expect(readFileSync(join(claude, 'skills', 'notes', 'SKILL.md'), 'utf8')).toBe(SKILL);
    expect(removeSkillsLeftovers(agents, home, agentRoot)).toEqual([]);
  });

  test('a skills folder that holds anything else keeps it, and only the releases go', () => {
    oldDelivery();
    writeFileSync(join(home, 'notes.txt'), 'mine');
    expect(removeSkillsLeftovers(agents, home, null)).toContain(join(home, 'releases'));
    expect(readdirSync(home)).toEqual(['notes.txt']);
    expect(existsSync(agentRoot)).toBe(true);
  });

  test('a symlink with a leftover name is left alone with a warning, and its target is never touched', () => {
    const target = join(root, 'elsewhere');
    mkdirSync(join(target, 'inside'), { recursive: true });
    writeFileSync(join(target, 'file.json'), 'not metro');
    symlinkSync(join(target, 'file.json'), join(agents, 'org-skills.json'));
    mkdirSync(join(agents, 'skills-imported.json'));
    mkdirSync(home, { recursive: true });
    symlinkSync(target, join(home, 'releases'));
    symlinkSync(target, agentRoot);
    const warn = spyOn(log, 'warn');
    try {
      expect(removeSkillsLeftovers(agents, home, agentRoot)).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(4);
    } finally {
      warn.mockRestore();
    }
    expect(lstatSync(join(agents, 'org-skills.json')).isSymbolicLink()).toBe(true);
    expect(lstatSync(join(agents, 'skills-imported.json')).isDirectory()).toBe(true);
    expect(lstatSync(join(home, 'releases')).isSymbolicLink()).toBe(true);
    expect(lstatSync(agentRoot).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(target, 'file.json'), 'utf8')).toBe('not metro');
    expect(existsSync(join(target, 'inside'))).toBe(true);
  });

  test('a skills folder that is itself a symlink is left alone with a warning', () => {
    const target = join(root, 'elsewhere');
    mkdirSync(join(target, 'releases', SET), { recursive: true });
    mkdirSync(join(root, 'metro'), { recursive: true });
    symlinkSync(target, home);
    const warn = spyOn(log, 'warn');
    try {
      expect(removeSkillsLeftovers(agents, home, null)).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
    expect(existsSync(join(target, 'releases', SET))).toBe(true);
  });

  test('missing folders are fine and log no warning', () => {
    const warn = spyOn(log, 'warn');
    try {
      expect(removeSkillsLeftovers(join(root, 'absent'), join(root, 'absent-skills'), join(root, 'absent-claude', 'metro-skills'))).toEqual([]);
      expect(removeSkillsLeftovers(agents, home, agentRoot)).toEqual([]);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  test('the folders are the ones the old delivery used', () => {
    process.env.METRO_SKILLS_DIR = home;
    process.env.METRO_CLAUDE_DIR = claude;
    expect(oldSkillsHome()).toBe(home);
    expect(oldAgentSkillsRoot()).toBe(agentRoot);
  });
});
