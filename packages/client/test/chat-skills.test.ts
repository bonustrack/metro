import { describe, expect, test } from 'bun:test';
import { chatSkillChoices, skillChoicesOf } from '../src/api/chat-skills.ts';

describe('the skills a chat composer offers', () => {
  test('are the server’s own skills and the organization skills it loaded, once each by name, sorted', () => {
    const body = {
      skills: [
        { id: 'user:metro', name: 'metro', description: 'How this box works.' },
        { id: 'user:review-pr', name: 'review-pr', description: 'Review a pull request\n  end to end.' },
      ],
      org: { set: 'abc', skills: [{ name: 'weekly-report', description: 'The Monday report.', revision: 3, shadowed: false }, { name: 'review-pr', description: 'The organization copy', revision: 1, shadowed: true }], loadedAt: 1, problem: null, imported: null },
    };
    expect(skillChoicesOf(body)).toEqual([
      { name: 'metro', description: 'How this box works.' },
      { name: 'review-pr', description: 'Review a pull request end to end.' },
      { name: 'weekly-report', description: 'The Monday report.' },
    ]);
  });

  test('leave out what no slash could name, and read an answer without organization skills', () => {
    expect(skillChoicesOf({ skills: [{ name: 'Bad Name' }, { name: '../x' }, { name: 'old', managed: true }, { name: 'ok' }, 'text', null] })).toEqual([{ name: 'ok', description: '' }]);
    expect(skillChoicesOf(null)).toEqual([]);
    expect(skillChoicesOf({ skills: 'none', org: { skills: null } })).toEqual([]);
  });
});

const OWN = { skills: [{ id: 'user:metro', name: 'metro', description: 'How this box works.' }, { id: 'user:notes', name: 'notes', description: 'Local notes.' }], org: null, orgSkillsVia: 'mcp' };
const GIVEN = [
  { id: 'skill000001', name: 'weekly-report', description: 'The Monday report.', revision: 3 },
  { id: 'skill000002', name: 'notes', description: 'The organization copy.', revision: 1 },
  { id: 'skill000003', name: 'hidden-one', description: 'Only for people: disable-model-invocation.', revision: 1 },
];

describe('the skills a chat composer offers, read from the box and from api.metro.box', () => {
  test('a box that loads skills through Metro: its own skills, then every skill the organization gave the agent, once each', async () => {
    expect(await chatSkillChoices(() => Promise.resolve(OWN), () => Promise.resolve(GIVEN))).toEqual([
      { name: 'hidden-one', description: 'Only for people: disable-model-invocation.' },
      { name: 'metro', description: 'How this box works.' },
      { name: 'notes', description: 'Local notes.' },
      { name: 'weekly-report', description: 'The Monday report.' },
    ]);
  });

  test('an older box that loaded the set on disk: its list only adds what api.metro.box did not name', async () => {
    const old = { skills: [{ id: 'user:metro', name: 'metro' }], org: { set: 'abc', skills: [{ name: 'weekly-report', description: 'The box copy.', revision: 2 }, { name: 'removed-since', description: 'Still loaded on the box.', revision: 1 }], loadedAt: 1, problem: null, imported: null } };
    expect(await chatSkillChoices(() => Promise.resolve(old), () => Promise.resolve(GIVEN.slice(0, 1)))).toEqual([
      { name: 'metro', description: '' },
      { name: 'removed-since', description: 'Still loaded on the box.' },
      { name: 'weekly-report', description: 'The Monday report.' },
    ]);
  });

  test('a failed read of one source keeps the other, and only both failing is a failure', async () => {
    const down = (): Promise<never> => Promise.reject(new Error('down'));
    expect((await chatSkillChoices(down, () => Promise.resolve(GIVEN))).map((one) => one.name)).toEqual(['hidden-one', 'notes', 'weekly-report']);
    expect((await chatSkillChoices(() => Promise.resolve(OWN), down)).map((one) => one.name)).toEqual(['metro', 'notes']);
    await expect(chatSkillChoices(down, down)).rejects.toThrow('down');
    await expect(chatSkillChoices(() => Promise.reject(new Error('box')), () => Promise.reject(new Error('api')))).rejects.toThrow('box');
  });
});
