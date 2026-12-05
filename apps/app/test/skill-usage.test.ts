import { describe, expect, test } from 'bun:test';
import type { SkillsUsage, SkillUse, SkillUses, UsesRow } from '@metro-labs/client/api/skill-usage';
import {
  choiceOfDays,
  COUNTED_NOTE,
  dayTimes,
  daysOfChoice,
  everUsed,
  isBuiltin,
  mostUsed,
  mostUsedLine,
  noUsesWords,
  overviewTiles,
  recentLine,
  rowLine,
  skillTotalWords,
  unusedGroups,
  unusedStep,
  USES_COUNTED_FROM,
} from '../src/lib/skill-usage.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2027, 2, 1, 12);
const iso = (ms: number): string => new Date(ms).toISOString();
const ago = (days: number): string => iso(NOW - days * DAY);

function skill(name: string, over: Partial<SkillUses> = {}): SkillUses {
  return { id: `${name}-id`, name, uses: 0, lastUsedAt: null, agents: 0, createdAt: ago(300), ...over };
}

function usage(skills: SkillUses[], over: Partial<SkillsUsage> = {}): SkillsUsage {
  return { days: 30, since: ago(29), total: 0, perDay: [], skills, builtins: [], agents: [], ...over };
}

const builtin = (name: string, over: Partial<UsesRow> = {}): UsesRow => ({ id: `metro:${name}`, name, uses: 0, lastUsedAt: null, agents: 0, ...over });

const USE: SkillUse = { id: 'u1', at: ago(1), agent: 'a1', agentName: 'Emma', by: 'model', thread: null, origin: 'box', revision: 3 };

describe('skill usage words', () => {
  test('a list row says the uses of its window and the last use, or that it was never used', () => {
    expect(rowLine(undefined, 30, NOW)).toBe('Never used');
    expect(rowLine(skill('a'), 30, NOW)).toBe('Never used');
    expect(rowLine(skill('a', { uses: 12, lastUsedAt: ago(2) }), 30, NOW)).toBe('12 uses in 30 days · 2 d ago');
    expect(rowLine(skill('a', { uses: 1, lastUsedAt: iso(NOW - 3 * 3_600_000) }), 30, NOW)).toBe('1 use in 30 days · 3 h ago');
    expect(rowLine(skill('a', { lastUsedAt: ago(45) }), 30, NOW)).toBe(`Last used ${new Date(NOW - 45 * DAY).toLocaleDateString()}`);
  });

  test('the overview with no use says why, and that uses are counted from release', () => {
    expect(noUsesWords(usage([skill('a')]))).toBe(`No skill has been loaded yet. ${COUNTED_NOTE}`);
    expect(COUNTED_NOTE).toBe('Uses are counted from December 5, 2026, each time an agent loads a skill through Metro.');
    expect(noUsesWords(usage([skill('a', { lastUsedAt: ago(40) })], { days: 7 }))).toBe('No skill was loaded in the last 7 days.');
  });

  test('the tiles count uses, skills used out of all, and agents', () => {
    const tiles = overviewTiles(usage([skill('a', { uses: 3 }), skill('b')], { total: 3, agents: [{ id: 'a1', name: 'Emma', uses: 3, skills: 1 }] }));
    expect(tiles.map((tile) => [tile.label, tile.value, tile.detail])).toEqual([
      ['Uses', '3', 'in the last 30 days'],
      ['Skills used', '1 of 2', 'loaded at least once'],
      ['Agents', '1', 'loaded at least one skill'],
    ]);
  });

  test('most used keeps the five skills with the most uses in the range', () => {
    const skills = ['a', 'b', 'c', 'd', 'e', 'f'].map((name, at) => skill(name, { uses: at, lastUsedAt: ago(1), agents: 1 }));
    expect(mostUsed(usage([...skills, skill('g', { uses: 5 })])).map((one) => one.name)).toEqual(['f', 'g', 'e', 'd', 'c']);
    expect(mostUsedLine(skill('a', { agents: 2, lastUsedAt: ago(1) }), NOW)).toBe('2 agents · last used 1 d ago');
  });

  test("Metro's own skills count in the tiles and in most used, marked as Metro's, and never in unused", () => {
    const stage = builtin('stage', { uses: 4, agents: 2, lastUsedAt: ago(1) });
    const all = usage([skill('a', { uses: 3, lastUsedAt: ago(1) }), skill('b', { createdAt: ago(300) })], { total: 7, builtins: [stage, builtin('memory', { lastUsedAt: ago(200) })] });
    expect(overviewTiles(all)[1]?.value).toBe('2 of 4');
    expect(mostUsed(all).map((one) => one.name)).toEqual(['stage', 'a']);
    expect([isBuiltin(all, stage), isBuiltin(all, skill('a'))]).toEqual([true, false]);
    expect(mostUsedLine(stage, NOW, true)).toBe("Metro's own skill · 2 agents · last used 1 d ago");
    expect(unusedGroups(all.skills, NOW).flatMap((group) => group.skills.map((one) => one.name))).toEqual(['b']);
    expect(everUsed(usage([skill('a')], { builtins: [stage] }))).toBe(true);
  });

  test('a skill is unused once it went 30, 60 or 90 days without a use', () => {
    expect(unusedStep(skill('a', { lastUsedAt: ago(10) }), NOW)).toBeNull();
    expect(unusedStep(skill('a', { lastUsedAt: ago(45) }), NOW)).toBe(30);
    expect(unusedStep(skill('a', { lastUsedAt: ago(70) }), NOW)).toBe(60);
    expect(unusedStep(skill('a', { lastUsedAt: ago(100) }), NOW)).toBe(90);
  });

  test('a skill never used is new for its first 30 days, and counting time only starts at release', () => {
    expect(unusedStep(skill('a', { createdAt: ago(10) }), NOW)).toBeNull();
    expect(unusedStep(skill('a', { createdAt: ago(45) }), NOW)).toBe('never');
    expect(unusedStep(skill('a', { createdAt: ago(400) }), USES_COUNTED_FROM + 10 * DAY)).toBeNull();
    expect(unusedStep(skill('a', { createdAt: ago(400) }), USES_COUNTED_FROM + 31 * DAY)).toBe('never');
    expect(unusedStep(skill('a', { createdAt: ago(400) }), USES_COUNTED_FROM + 200 * DAY)).toBe('never');
  });

  test('unused skills are grouped 30, 60, 90 days then never, the quietest first in each group', () => {
    const skills = [skill('fresh', { lastUsedAt: ago(1) }), skill('b', { lastUsedAt: ago(40) }), skill('a', { lastUsedAt: ago(50) }), skill('old', { lastUsedAt: ago(95) }), skill('never'), skill('new', { createdAt: ago(3) })];
    expect(unusedGroups(skills, NOW).map((group) => [group.label, group.skills.map((one) => one.name)])).toEqual([
      ['No use in 30 days', ['a', 'b']],
      ['No use in 90 days', ['old']],
      ['Never used', ['never']],
    ]);
  });

  test('a use says who asked, where, through what and which revision', () => {
    expect(recentLine(USE)).toBe('Chosen by the agent · revision 3');
    expect(recentLine({ ...USE, by: 'person', thread: 'chat' })).toBe('Asked for by a person in a chat · revision 3');
    expect(recentLine({ ...USE, thread: 'worker', origin: 'key', revision: 0 })).toBe('Chosen by the agent in a worker · with an access key');
  });

  test("a skill's total names the range and the agents", () => {
    expect(skillTotalWords({ total: 0, days: 7, agents: [] })).toBe('No use in the last 7 days.');
    expect(skillTotalWords({ total: 12, days: 30, agents: [1, 2] })).toBe('12 uses in the last 30 days, by 2 agents.');
  });

  test('days read as local dates so the chart shows the day the route counted', () => {
    expect(dayTimes([{ day: '2026-12-05', uses: 1 }]).map((at) => new Date(at).getDate())).toEqual([5]);
    expect(daysOfChoice(choiceOfDays(7))).toBe(7);
    expect(daysOfChoice(choiceOfDays(30))).toBe(30);
  });
});
