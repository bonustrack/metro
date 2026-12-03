import { describe, expect, test } from 'bun:test';
import { skillChoicesOf } from '../src/api/chat-skills.ts';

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
