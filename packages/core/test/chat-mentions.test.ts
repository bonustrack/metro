import { describe, expect, test } from 'bun:test';
import { asidesOfContext, chatAsidesOf, chatMentionsOf, isAside, mentionNameOf, mentionSpans, mentionsIn } from '../src/chat-mentions.ts';

const AGENT = { id: 'agent000001', name: 'Emma' };
const PAUL = { id: 'user_paul', name: 'Paul Martin' };
const PAULA = { id: 'user_paula', name: 'Paul' };
const PEOPLE = [AGENT, PAUL, PAULA];

describe('chat mentions', () => {
  test('a mention is an @ at the start or after a space, followed by a known name', () => {
    expect(mentionSpans('@Emma hi', PEOPLE)).toEqual([{ ...AGENT, start: 0, end: 5 }]);
    expect(mentionSpans('hi @emma, and\n@PAUL MARTIN!', PEOPLE)).toEqual([{ ...AGENT, start: 3, end: 8 }, { ...PAUL, start: 14, end: 26 }]);
    expect(mentionSpans('mail paul@Emma.example', PEOPLE)).toEqual([]);
    expect(mentionSpans('@Emmanuel and @Paulette', PEOPLE)).toEqual([]);
  });

  test('the longest name wins, and a shorter one still matches alone', () => {
    expect(mentionSpans('@Paul Martin @Paul', PEOPLE).map((span) => span.id)).toEqual(['user_paul', 'user_paula']);
    expect(mentionSpans("@Paul's turn", PEOPLE).map((span) => span.id)).toEqual(['user_paula']);
  });

  test('a name that changes length in lower case does not move the spans', () => {
    const odd = { id: 'user_odd', name: 'İpek' };
    expect(mentionSpans('x @İpek y @Emma', [odd, AGENT])).toEqual([{ ...odd, start: 2, end: 7 }, { ...AGENT, start: 10, end: 15 }]);
  });

  test('the people mentioned are listed once each, in order', () => {
    expect(mentionsIn('@Paul @Emma @paul', PEOPLE)).toEqual([PAULA, AGENT]);
    expect(mentionsIn('nobody here', PEOPLE)).toEqual([]);
    expect(mentionsIn('@Emma', [])).toEqual([]);
  });

  test('finds everyone a message names, however many', () => {
    const crowd = Array.from({ length: 120 }, (_, at) => ({ id: `agent${String(at)}`, name: `Agent ${String(at)}` }));
    expect(mentionsIn(crowd.map(({ name }) => `@${name}`).join(' '), crowd)).toEqual(crowd);
  });

  test('a message that starts by mentioning a person is an aside, unless it also mentions the agent', () => {
    expect(isAside('@Paul Martin can you check?', PEOPLE, AGENT.id)).toBe(true);
    expect(isAside('  @Paul look', PEOPLE, AGENT.id)).toBe(true);
    expect(isAside('@Paul look, @Emma summarize it', PEOPLE, AGENT.id)).toBe(false);
    expect(isAside('@Emma ask @Paul', PEOPLE, AGENT.id)).toBe(false);
    expect(isAside('ask @Paul about it', PEOPLE, AGENT.id)).toBe(false);
    expect(isAside('@Nobody hello', PEOPLE, AGENT.id)).toBe(false);
    expect(isAside('', PEOPLE, AGENT.id)).toBe(false);
  });

  test('a name is one line, else the email, else nothing', () => {
    expect(mentionNameOf({ name: ' Paul\n Martin ', email: 'p@x.co' })).toBe('Paul Martin');
    expect(mentionNameOf({ name: null, email: 'p@x.co' })).toBe('p@x.co');
    expect(mentionNameOf({ name: '  ', email: null })).toBeNull();
    expect(mentionNameOf({ name: 'x'.repeat(121), email: null })).toBeNull();
  });

  test('stored mentions and asides are read strictly', () => {
    expect(chatMentionsOf([{ id: 'user_paul', name: 'Paul' }, { id: 'bad id', name: 'x' }, { id: 'a', name: '' }, 4])).toEqual([{ id: 'user_paul', name: 'Paul' }]);
    expect(chatMentionsOf('no')).toEqual([]);
    expect(chatAsidesOf([{ name: 'Paul', email: 'p@x.co', text: 'hi' }, { name: '', text: 'x' }, { name: 'A', text: ' ' }, { name: 'B', email: 4, text: 'y' }])).toEqual([
      { name: 'Paul', email: 'p@x.co', text: 'hi' },
      { name: 'B', email: null, text: 'y' },
    ]);
    expect(chatAsidesOf(Array.from({ length: 12 }, (_, n) => ({ name: 'P', text: String(n) }))).map((aside) => aside.text)).toEqual(['4', '5', '6', '7', '8', '9', '10', '11']);
    expect(chatAsidesOf([{ name: 'P', text: 'x'.repeat(5000) }])[0]?.text).toHaveLength(2000);
    expect(asidesOfContext('[{"name":"P","text":"t"}]')).toEqual([{ name: 'P', email: null, text: 't' }]);
    expect(asidesOfContext('{not json')).toEqual([]);
  });
});
