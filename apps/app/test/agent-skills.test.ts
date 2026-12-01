import { describe, expect, test } from 'bun:test';
import type { BoxSkillSync } from '@metro-labs/client/api/box-skills';
import type { ClaudeSkill, SkillListing } from '@metro-labs/client/api/claude';
import type { SkillRow } from '@metro-labs/client/api/org-skills';
import { givenLine, metroSkillsOf, ORG_SKILLS_SINCE, serverFactsOf, SHADOWED_LINE, skillHomeOf, syncWords, usesOrgSkills, waitsForServer } from '../src/lib/agent-skills.ts';

const NOW = Date.parse('2026-12-02T12:00:00.000Z');
const MIN = 60_000;

const skill = (name: string, revision = 1, description = 'Take notes.'): SkillRow => ({
  id: `${name}-id`.padEnd(11, '0').slice(0, 11), name, description, origin: 'page', source: null, revision, size: 1, updatedAt: null, updatedBy: null, agents: [],
});

const local = (name: string, managed = false): ClaudeSkill => ({ id: `${managed ? 'github' : 'user'}:${name}`, name, title: name, description: `${name} rules`, path: '', editable: !managed, updatedAt: null, ...(managed ? { managed: true } : {}) });

const sync = (extra: Partial<BoxSkillSync> = {}): BoxSkillSync => ({
  set: 'a'.repeat(64), skills: [{ name: 'notes', revision: 2, shadowed: false }], loadedAt: NOW - 2 * MIN, problem: null, imported: null, ...extra,
});

describe('which skills page an agent gets', () => {
  test('a box on beta.346 or later, an unknown version and an agent without a server use the organization', () => {
    expect(ORG_SKILLS_SINCE).toBe('0.1.0-beta.346');
    expect(usesOrgSkills({ remote: false, version: '0.1.0-beta.346' })).toBe(true);
    expect(usesOrgSkills({ remote: false, version: '0.1.0-beta.350' })).toBe(true);
    expect(usesOrgSkills({ remote: false, version: null })).toBe(true);
    expect(usesOrgSkills({ remote: true, version: null })).toBe(true);
    expect(usesOrgSkills({ remote: false, version: '0.1.0-beta.345' })).toBe(false);
  });

  test('a backup moves skills through the organization only with an agent id', () => {
    expect(skillHomeOf({ remote: false, version: '0.1.0-beta.346' }, 'emma0000001', true)).toEqual({ kind: 'org', agent: 'emma0000001', admin: true });
    expect(skillHomeOf({ remote: false, version: '0.1.0-beta.346' }, 'emma0000001', false)).toEqual({ kind: 'org', agent: 'emma0000001', admin: false });
    expect(skillHomeOf({ remote: false, version: '0.1.0-beta.345' }, 'emma0000001', true)).toEqual({ kind: 'box' });
    expect(skillHomeOf({ remote: false, version: null }, null, true)).toEqual({ kind: 'box' });
  });
});

describe("Metro's own skills", () => {
  test("only metro, stage and memory, in that order, never a GitHub copy or the agent's own", () => {
    const skills = [local('mine'), local('memory'), local('stage', true), local('metro'), local('stage')];
    expect(metroSkillsOf(skills).map((one) => one.id)).toEqual(['user:metro', 'user:stage', 'user:memory']);
    expect(metroSkillsOf([local('mine')])).toEqual([]);
  });
});

describe('a skill row on the agent', () => {
  test('a local skill with the same name, or one the box says wins, takes priority', () => {
    const listing: SkillListing = { skills: [local('metro'), local('notes'), local('team', true)], org: sync({ skills: [{ name: 'shared', revision: 1, shadowed: true }] }) };
    const facts = serverFactsOf(listing);
    expect([...facts.shadowed].sort()).toEqual(['notes', 'shared']);
    expect(givenLine(skill('notes', 2), facts)).toBe(SHADOWED_LINE);
    expect(givenLine(skill('shared'), facts)).toBe(SHADOWED_LINE);
    expect(givenLine(skill('team'), facts)).toBe('Waiting for the server · Take notes.');
  });

  test('a skill the server has not loaded, or holds at another revision, waits for it', () => {
    expect(waitsForServer(skill('notes', 2), sync())).toBe(false);
    expect(waitsForServer(skill('notes', 3), sync())).toBe(true);
    expect(waitsForServer(skill('other'), sync())).toBe(true);
    expect(waitsForServer(skill('notes', 9), sync({ skills: [{ name: 'notes', revision: null, shadowed: false }] }))).toBe(false);
    expect(waitsForServer(skill('notes', 2), sync({ loadedAt: null }))).toBe(true);
  });

  test('without a word from the server the row shows the skill as it is', () => {
    expect(givenLine(skill('notes'), null)).toBe('Take notes.');
    expect(givenLine(skill('notes', 1, ''), { sync: null, shadowed: new Set() })).toBe('No description yet');
    expect(givenLine(skill('notes', 2), { sync: sync(), shadowed: new Set() })).toBe('Take notes.');
  });
});

describe('the server line', () => {
  test('says when the server loaded the skills', () => {
    expect(syncWords(sync(), [skill('notes', 2)], NOW)).toEqual({ title: 'Loaded on the server 2 min ago', detail: null, bad: false });
    expect(syncWords(sync({ loadedAt: NOW - 10_000 }), [], NOW).title).toBe('Loaded on the server just now');
  });

  test('waits while a given skill is not loaded yet, or nothing was ever loaded', () => {
    expect(syncWords(sync(), [skill('notes', 3)], NOW)).toEqual({ title: 'Waiting for the server', detail: 'Last loaded 2 min ago', bad: false });
    expect(syncWords(sync({ loadedAt: null }), [], NOW)).toEqual({ title: 'Waiting for the server', detail: null, bad: false });
  });

  test("shows the server's problem first", () => {
    expect(syncWords(sync({ problem: 'Metro could not reach api.metro.box.' }), [skill('notes', 2)], NOW)).toEqual({ title: 'Metro could not reach api.metro.box.', detail: 'Last loaded 2 min ago', bad: true });
  });

  test('a server that reports nothing asks for an update', () => {
    expect(syncWords(null, [], NOW)).toEqual({ title: 'This server does not load organization skills yet', detail: 'Update Metro on it to load them.', bad: false });
  });
});
