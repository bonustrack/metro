import { describe, expect, test } from 'bun:test';
import { activeMention, insertMention, matchPeople, mentionChoices, mentionKey, mentionMarkdown, mentionQuery, type MentionChoice } from '../src/lib/mention-menu.ts';

const person = (id: string, name: string): MentionChoice => ({ id, name, seed: id, picture: null });
const EMMA = person('agent000001', 'Emma');
const PAUL = person('user_paul', 'Paul Martin');
const ANNA = person('user_anna', 'Anna-Maria Lopez');
const PEOPLE = [EMMA, PAUL, ANNA, person('u4', 'Dan'), person('u5', 'Eve'), person('u6', 'Finn'), person('u7', 'Gus')];

describe('the @ menu', () => {
  test('opens on an @ at the start or after a space, and closes at the next space', () => {
    expect(mentionQuery('@', 1)).toEqual({ range: { start: 0, end: 1 }, typed: '' });
    expect(mentionQuery('hi @pa', 6)).toEqual({ range: { start: 3, end: 6 }, typed: 'pa' });
    expect(mentionQuery('line\n@em rest', 8)).toEqual({ range: { start: 5, end: 8 }, typed: 'em' });
    expect(mentionQuery('mail a@b', 8)).toBeNull();
    expect(mentionQuery('@paul ', 6)).toBeNull();
    expect(mentionQuery('@paul', 99)).toEqual({ range: { start: 0, end: 5 }, typed: 'paul' });
    expect(mentionKey(mentionQuery('hi @pa', 6))).toBe('3:pa');
    expect(mentionKey(null)).toBe('');
  });

  test('lists six people at most, a word that starts with what was typed first', () => {
    expect(matchPeople(PEOPLE, '')).toEqual(PEOPLE.slice(0, 6));
    expect(matchPeople(PEOPLE, 'ma').map((p) => p.id)).toEqual(['user_paul', 'user_anna', 'agent000001']);
    expect(matchPeople(PEOPLE, 'LOP').map((p) => p.id)).toEqual(['user_anna']);
    expect(matchPeople(PEOPLE, 'zz')).toEqual([]);
  });

  test('a pick writes the name after the @ with one space, and keeps what follows', () => {
    expect(insertMention('hi @pa', { start: 3, end: 6 }, 'Paul Martin')).toEqual({ text: 'hi @Paul Martin ', caret: 16 });
    expect(insertMention('@em see this', { start: 0, end: 3 }, 'Emma')).toEqual({ text: '@Emma see this', caret: 6 });
  });

  test('the lit row stays on the same person while the list is the same question', () => {
    expect(activeMention(PEOPLE, '0:', { key: '0:', id: 'user_anna' })).toBe(2);
    expect(activeMention(PEOPLE, '0:p', { key: '0:', id: 'user_anna' })).toBe(0);
    expect(activeMention(PEOPLE, '0:', { key: '0:', id: 'gone' })).toBe(0);
  });
});

describe('a mention in a message', () => {
  test('becomes a link the message view draws as a name, with its Markdown signs made plain', () => {
    expect(mentionMarkdown('@Emma hi @Paul Martin!', [EMMA, PAUL])).toBe('[@Emma](mention:agent000001) hi [@Paul Martin](mention:user_paul)!');
    expect(mentionMarkdown('@Anna-Maria Lopez ok', [ANNA])).toBe('[@Anna\\-Maria Lopez](mention:user_anna) ok');
    expect(mentionMarkdown('@a_b* x', [person('u9', 'a_b*')])).toBe('[@a\\_b\\*](mention:u9) x');
    expect(mentionMarkdown('@Emma', [])).toBe('@Emma');
    expect(mentionMarkdown('no one here', [EMMA])).toBe('no one here');
  });

  test('is left alone inside code', () => {
    expect(mentionMarkdown('run `@Emma` then @Emma', [EMMA])).toBe('run `@Emma` then [@Emma](mention:agent000001)');
    expect(mentionMarkdown('```\n@Emma\n```\n@Emma', [EMMA])).toBe('```\n@Emma\n```\n[@Emma](mention:agent000001)');
  });
});

describe('who can be mentioned', () => {
  const people = [
    { id: 'me', name: 'Me', email: null, picture: null },
    { id: 'user_paul', name: 'Paul Martin', email: null, picture: 'https://x/p.png' },
    { id: 'left', name: 'Left', email: null, picture: null },
    { id: 'nameless', name: null, email: null, picture: null },
  ];
  const agent = { name: 'Emma', seed: 'emma.box', avatar: null };

  test('the agent first, then the people of a private chat, never yourself or someone without a name', () => {
    const chat = { agent: 'agent000001', createdBy: 'me', shared: 'private' as const, members: ['user_paul', 'nameless'], guests: [] };
    expect(mentionChoices({ chat, people, organization: null, agent, me: 'me' })).toEqual([
      { id: 'agent000001', name: 'Emma', seed: 'emma.box', picture: null },
      { id: 'user_paul', name: 'Paul Martin', seed: 'user_paul', picture: 'https://x/p.png' },
    ]);
  });

  test('everyone in the organization for a chat open to it, and an agent with no name is left out', () => {
    const chat = { agent: 'agent000001', createdBy: 'me', shared: 'organization' as const, members: [], guests: [] };
    const organization = [{ id: 'user_zoe', name: null, email: 'zoe@x.co', picture: null }];
    expect(mentionChoices({ chat, people, organization, agent: { ...agent, name: null }, me: 'me' }).map((p) => p.name)).toEqual(['zoe@x.co']);
    expect(mentionChoices({ chat, people, organization: null, agent, me: 'me' }).map((p) => p.id)).toEqual(['agent000001', 'user_paul', 'left']);
  });

  test('every agent of a chat with several is offered', () => {
    const chat = { agent: 'agent000001', createdBy: 'me', shared: 'private' as const, members: ['user_paul'], guests: [] };
    const agents = [{ id: 'agent000002', name: 'Rex', seed: 'rex.box', avatar: null }];
    expect(mentionChoices({ chat, people, organization: null, agent, agents, me: 'me' }).map((p) => [p.id, p.name, p.seed])).toEqual([
      ['agent000001', 'Emma', 'emma.box'],
      ['agent000002', 'Rex', 'rex.box'],
      ['user_paul', 'Paul Martin', 'user_paul'],
    ]);
  });

  test('guests appear once in private and organization chats', () => {
    const guest = { id: 'guest', email: 'guest@example.com', access: 'read' as const };
    const roster = [...people, { ...guest, name: 'Chaitu !', picture: null }];
    for (const shared of ['private', 'organization'] as const) {
      const chat = { agent: 'agent000001', createdBy: 'me', shared, members: [], guests: [guest] };
      const choices = mentionChoices({ chat, people: roster, organization: [], agent, me: 'me' });
      expect(matchPeople(choices, 'chai').map((person) => person.name)).toEqual(['Chaitu !']);
    }
  });
});
