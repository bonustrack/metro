import { describe, expect, test } from 'bun:test';
import type { SkillChoice } from '@metro-labs/client/api/chat-skills';
import { skillsSourceOf } from '../src/lib/chat-queries.ts';
import { activeIndex, caretIn, insertSkill, matchSkills, menuAction, menuView, queryKey, scrollFor, skillQuery, type MenuAction } from '../src/lib/skill-menu.ts';

const skill = (name: string): SkillChoice => ({ name, description: `${name} things` });
const SKILLS = ['memory', 'metro', 'review-pr', 'stage', 'weekly-report'].map(skill);
const names = (list: SkillChoice[]): string[] => list.map((one) => one.name);

describe('typing / opens the skill list', () => {
  test('at the start of the message or right after a space or a new line, with what follows the slash as the filter', () => {
    expect(skillQuery('/', 1)).toEqual({ range: { start: 0, end: 1 }, typed: '' });
    expect(skillQuery('/rev', 4)).toEqual({ range: { start: 0, end: 4 }, typed: 'rev' });
    expect(skillQuery('please /st', 10)).toEqual({ range: { start: 7, end: 10 }, typed: 'st' });
    expect(skillQuery('first line\n/me', 14)).toEqual({ range: { start: 11, end: 14 }, typed: 'me' });
  });

  test('not inside a word, a path or a link, and not once a space follows the name', () => {
    for (const [text, caret] of [['a/b', 3], ['https://metro.box/', 18], ['/usr/bin', 8], ['/review-pr 513', 14], ['hello', 5], ['', 0]] as const) expect(skillQuery(text, caret)).toBeNull();
  });

  test('follows the caret: what is typed before it is the filter and what a pick replaces, so nothing after it is lost', () => {
    expect(skillQuery('/review now', 4)).toEqual({ range: { start: 0, end: 4 }, typed: 'rev' });
    expect(skillQuery('/meplease', 3)).toEqual({ range: { start: 0, end: 3 }, typed: 'me' });
    expect(skillQuery('/review now', 11)).toBeNull();
    expect(skillQuery('/me', 99)).toEqual({ range: { start: 0, end: 3 }, typed: 'me' });
  });

  test('each place and filter is its own list, so Escape closes only that one', () => {
    expect(queryKey(skillQuery('/me', 3))).toBe('0:me');
    expect(queryKey(skillQuery('/met', 4))).toBe('0:met');
    expect(queryKey(null)).toBe('');
  });
});

describe('which skills show', () => {
  test('names that start with the filter first, then names that contain it, each in the listed order', () => {
    expect(names(matchSkills(SKILLS, ''))).toEqual(['memory', 'metro', 'review-pr', 'stage', 'weekly-report']);
    expect(names(matchSkills(SKILLS, 'r'))).toEqual(['review-pr', 'memory', 'metro', 'weekly-report']);
    expect(names(matchSkills(SKILLS, 'ME'))).toEqual(['memory', 'metro']);
    expect(names(matchSkills(SKILLS, 'pr'))).toEqual(['review-pr']);
    expect(matchSkills(SKILLS, 'nothing')).toEqual([]);
  });

  test('the highlighted row stays on the same skill while the list changes, else the first row', () => {
    const shown = matchSkills(SKILLS, 'r');
    expect(activeIndex(shown, '0:r', { key: '0:r', name: 'weekly-report' })).toBe(3);
    expect(activeIndex(shown, '0:r', { key: '0:', name: 'weekly-report' })).toBe(0);
    expect(activeIndex(shown, '0:r', { key: '0:r', name: 'stage' })).toBe(0);
  });
});

describe('the keyboard while the list is open', () => {
  const press = (key: string, count = 3, active = 0, shift = false): MenuAction | null => menuAction(key, shift, count, active);

  test('Up and Down move and wrap around, Enter and Tab pick, Escape closes', () => {
    expect(press('ArrowDown')).toEqual({ kind: 'move', index: 1 });
    expect(press('ArrowDown', 3, 2)).toEqual({ kind: 'move', index: 0 });
    expect(press('ArrowUp')).toEqual({ kind: 'move', index: 2 });
    expect(press('Enter')).toEqual({ kind: 'pick' });
    expect(press('Tab')).toEqual({ kind: 'pick' });
    expect(press('Escape')).toEqual({ kind: 'close' });
  });

  test('while the list loads or failed, the arrows and Enter do nothing, so neither history nor send fires, and Escape still closes', () => {
    for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Tab']) expect(press(key, 0)).toEqual({ kind: 'hold' });
    expect(press('Escape', 0)).toEqual({ kind: 'close' });
  });

  test('every other key types as usual, and Shift+Enter is still a new line', () => {
    for (const key of ['a', '/', ' ', 'Backspace', 'ArrowLeft']) expect(press(key)).toBeNull();
    expect(press('Enter', 3, 0, true)).toBeNull();
  });
});

describe('picking a skill', () => {
  test('replaces the slash and what was typed with /name and a space, and puts the caret after them', () => {
    expect(insertSkill('/rev', { start: 0, end: 4 }, 'review-pr')).toEqual({ text: '/review-pr ', caret: 11 });
    expect(insertSkill('please /st', { start: 7, end: 10 }, 'stage')).toEqual({ text: 'please /stage ', caret: 14 });
  });

  test('keeps the rest of the message, without doubling a space that is already there', () => {
    expect(insertSkill('/re 513', { start: 0, end: 3 }, 'review-pr')).toEqual({ text: '/review-pr 513', caret: 11 });
    expect(insertSkill('/meplease', { start: 0, end: 3 }, 'memory')).toEqual({ text: '/memory please', caret: 8 });
    expect(insertSkill('/me\nnext line', { start: 0, end: 3 }, 'memory')).toEqual({ text: '/memory \nnext line', caret: 8 });
  });
});

describe('a list longer than eight rows scrolls', () => {
  test('only as far as needed to keep the highlighted row in view', () => {
    expect(scrollFor(3, 0, 36)).toBeNull();
    expect(scrollFor(8, 0, 36)).toBe(36);
    expect(scrollFor(11, 36, 36)).toBe(144);
    expect(scrollFor(2, 144, 36)).toBe(72);
    expect(scrollFor(0, 144, 36)).toBe(0);
  });
});

describe('what the list shows', () => {
  const query = { range: { start: 0, end: 2 }, typed: 'me' };
  const none = { key: '', name: '' };

  test('a placeholder while the skills load, one line when they could not be read, never an empty list', () => {
    expect(menuView({ data: undefined, error: null }, query, none)).toEqual({ kind: 'loading' });
    expect(menuView({ data: undefined, error: new Error('offline') }, query, none)).toEqual({ kind: 'failed' });
    expect(menuView({ data: [], error: null }, query, none)).toBeNull();
    expect(menuView({ data: SKILLS, error: null }, { range: query.range, typed: 'zzz' }, none)).toBeNull();
  });

  test('the matching skills once loaded, still shown while a later read fails, with the highlighted row', () => {
    expect(menuView({ data: SKILLS, error: null }, query, { key: '0:me', name: 'metro' })).toEqual({ kind: 'list', matches: [skill('memory'), skill('metro')], active: 1 });
    expect(menuView({ data: SKILLS, error: new Error('offline') }, query, none)).toMatchObject({ kind: 'list', active: 0 });
  });

  test('the caret counts only for the text it was read on, else the end of the text', () => {
    expect(caretIn('/me and', { at: 3, text: '/me and' })).toBe(3);
    expect(caretIn('/me and more', { at: 3, text: '/me and' })).toBe(12);
    expect(caretIn('/me', null)).toBe(3);
  });
});

describe('the list on the chats home follows the agent picked there', () => {
  test('it reads the skills of the picked agent and its server, and none while that server is not open for chats', () => {
    expect(skillsSourceOf('lisa.ts.net', 'agentLISA01', { kind: 'open' })).toEqual({ host: 'lisa.ts.net', agent: 'agentLISA01' });
    expect(skillsSourceOf('rosa.ts.net', 'agentROSA01', { kind: 'wait' })).toBeNull();
    expect(skillsSourceOf('rosa.ts.net', 'agentROSA01', { kind: 'closed', why: 'offline' })).toBeNull();
    expect(skillsSourceOf(null, 'agentNONE01', { kind: 'open' })).toBeNull();
  });
});
