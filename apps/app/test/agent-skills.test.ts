import { describe, expect, test } from 'bun:test';
import type { BoxSkillSync } from '@metro-labs/client/api/box-skills';
import type { ClaudeSkill, SkillListing } from '@metro-labs/client/api/claude';
import type { SkillRow } from '@metro-labs/client/api/org-skills';
import { givenLine, metroSkillsOf, serverFactsOf, serverWords, SHADOWED_LINE, syncWords, waitsForServer } from '../src/lib/agent-skills.ts';

const NOW = Date.parse('2026-12-02T12:00:00.000Z');
const MIN = 60_000;

const skill = (name: string, revision = 1, description = 'Take notes.'): SkillRow => ({
  id: `${name}-id`.padEnd(11, '0').slice(0, 11), name, description, origin: 'page', source: null, revision, size: 1, updatedAt: null, updatedBy: null, agents: [],
});

const local = (name: string): ClaudeSkill => ({ id: `user:${name}`, name, description: `${name} rules` });

const sync = (extra: Partial<BoxSkillSync> = {}): BoxSkillSync => ({
  set: 'a'.repeat(64), skills: [{ name: 'notes', revision: 2, shadowed: false }], loadedAt: NOW - 2 * MIN, problem: null, imported: null, ...extra,
});

describe("Metro's own skills", () => {
  test("only metro, stage and memory, in that order, never the agent's own", () => {
    const skills = [local('mine'), local('memory'), local('metro'), local('stage')];
    expect(metroSkillsOf(skills).map((one) => one.id)).toEqual(['user:metro', 'user:stage', 'user:memory']);
    expect(metroSkillsOf([local('mine')])).toEqual([]);
  });
});

describe('a skill row on the agent', () => {
  test('a local skill with the same name, or one the box says wins, takes priority', () => {
    const listing: SkillListing = { skills: [local('metro'), local('notes')], org: sync({ skills: [{ name: 'shared', revision: 1, shadowed: true }] }), throughMetro: false };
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

describe('a server that loads organization skills through Metro', () => {
  const through: SkillListing = { skills: [local('metro'), local('notes')], org: null, throughMetro: true };

  test('says the agent loads them when it needs one, never that it waits or needs an update', () => {
    expect(serverWords(through, [skill('notes', 3), skill('team')], NOW)).toEqual({ title: 'The agent loads these skills from Metro when it needs one', detail: null, bad: false });
  });

  test('shows each given skill as it is, and a local skill of the same name still takes priority for /name', () => {
    const facts = serverFactsOf(through);
    expect(givenLine(skill('team', 4), facts)).toBe('Take notes.');
    expect(givenLine(skill('notes'), facts)).toBe(SHADOWED_LINE);
  });

  test('an older server keeps its sync wording, and one that reports neither still asks for an update', () => {
    expect(serverWords({ org: sync(), throughMetro: false }, [skill('notes', 2)], NOW).title).toBe('Loaded on the server 2 min ago');
    expect(serverWords({ org: null, throughMetro: false }, [], NOW).title).toBe('This server does not load organization skills yet');
  });
});
