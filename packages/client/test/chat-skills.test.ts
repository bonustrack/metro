import { describe, expect, test } from 'bun:test';
import { chatSkillChoices, skillChoicesOf } from '../src/api/chat-skills.ts';
import { METRO_OWN_SKILLS, metroSkillsFor } from '../src/api/metro-skills.ts';

const GIVEN = [
  { id: 'skill000001', name: 'weekly-report', description: 'The Monday report.', revision: 3 },
  { id: 'skill000002', name: 'review-pr', description: 'Review a pull request\n  end to end.', revision: 1 },
  { id: 'skill000003', name: 'hidden-one', description: 'Only for people: disable-model-invocation.', revision: 1 },
];

const STAGE = METRO_OWN_SKILLS.find((skill) => skill.name === 'stage')?.description ?? '';
const MEMORY = METRO_OWN_SKILLS.find((skill) => skill.name === 'memory')?.description ?? '';

describe('the skills a chat composer offers', () => {
  test("are Metro's stage and memory and every skill the organization gave the agent, once each by name, sorted, with the organization skill's id, never the box's own listing", () => {
    expect(skillChoicesOf(GIVEN)).toEqual([
      { id: 'skill000003', name: 'hidden-one', description: 'Only for people: disable-model-invocation.' },
      { id: null, name: 'memory', description: MEMORY },
      { id: 'skill000002', name: 'review-pr', description: 'Review a pull request end to end.' },
      { id: null, name: 'stage', description: STAGE },
      { id: 'skill000001', name: 'weekly-report', description: 'The Monday report.' },
    ]);
  });

  test("never offer the metro rules, a name no slash could name, or an organization copy of Metro's own names", () => {
    expect(skillChoicesOf([{ name: 'Bad Name' }, { name: '../x' }, { name: 'old', managed: true }, { name: 'ok' }, { id: 'skill000009', name: 'stage', description: 'A copy.' }, 'text', null])).toEqual([
      { id: null, name: 'memory', description: MEMORY },
      { id: null, name: 'ok', description: '' },
      { id: null, name: 'stage', description: STAGE },
    ]);
    expect(skillChoicesOf([]).map((one) => one.name)).toEqual(['memory', 'stage']);
  });

  test('are read from api.metro.box only, and its failure is the menu failure', async () => {
    expect((await chatSkillChoices(() => Promise.resolve(GIVEN.slice(0, 1)))).map((one) => one.name)).toEqual(['memory', 'stage', 'weekly-report']);
    await expect(chatSkillChoices(() => Promise.reject(new Error('api')))).rejects.toThrow('api');
  });
});

describe("Metro's own skills on the page", () => {
  test('an agent with a server has the metro rules, stage and memory; one without has stage and memory', () => {
    expect(metroSkillsFor(true).map((skill) => skill.name)).toEqual(['metro', 'stage', 'memory']);
    expect(metroSkillsFor(false).map((skill) => skill.name)).toEqual(['stage', 'memory']);
    expect(METRO_OWN_SKILLS.every((skill) => !skill.description.includes('plugin') && !skill.description.includes('edit it here'))).toBe(true);
  });
});
