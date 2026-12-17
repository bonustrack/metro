import { describe, expect, test } from 'bun:test';
import { agentUsage, arrangeAgents, inOrder } from '../src/lib/new-chat-agents.ts';

const agents = [{ id: 'tony' }, { id: 'alice' }, { id: 'emma' }, { id: 'pat' }];
const ids = (list: readonly { id: string }[]): string[] => list.map((one) => one.id);

describe('the agents of the new chat page', () => {
  test('usage counts only the chats the person started', () => {
    const chats = [
      { agent: 'emma', createdBy: 'me' },
      { agent: 'emma', createdBy: 'me' },
      { agent: 'alice', createdBy: 'me' },
      { agent: 'tony', createdBy: 'bob' },
    ];
    expect([...agentUsage(chats, 'me')]).toEqual([['emma', 2], ['alice', 1]]);
    expect([...agentUsage(chats, null)]).toEqual([]);
  });

  test('with no saved order the most used come first, and equal ones keep their place', () => {
    const usage = new Map([['emma', 5], ['alice', 2]]);
    expect(ids(arrangeAgents(agents, [], usage))).toEqual(['emma', 'alice', 'tony', 'pat']);
    expect(ids(arrangeAgents(agents, [], new Map()))).toEqual(['tony', 'alice', 'emma', 'pat']);
  });

  test('a saved order wins, an agent it does not name comes after by usage, and a name that is gone is skipped', () => {
    const usage = new Map([['emma', 5], ['alice', 2]]);
    expect(ids(arrangeAgents(agents, ['pat', 'gone', 'tony'], usage))).toEqual(['pat', 'tony', 'emma', 'alice']);
    expect(ids(inOrder(agents, ['emma', 'tony']))).toEqual(['emma', 'tony', 'alice', 'pat']);
  });
});
