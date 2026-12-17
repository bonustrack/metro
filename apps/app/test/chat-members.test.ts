import { describe, expect, test } from 'bun:test';
import type { Member } from '@metro-labs/client/api/organization';
import { memberChoices, memberLabel, sameMembers, toggledMember } from '../src/lib/chat-members.ts';

const member = (userId: string, name: string | null, email: string | null = null): Member => ({ membershipId: `m-${userId}`, userId, name, email, picture: null, role: 'member' });

const PEOPLE = [member('owner', 'Olga'), member('a', 'Ana', 'ana@example.com'), member('b', null, 'bob@example.com'), member('c', null)];

describe('picking the members of a chat', () => {
  test('the starter is never offered, and the people already in the chat come first', () => {
    expect(memberChoices(PEOPLE, 'owner', [], '').map((one) => one.userId)).toEqual(['a', 'b', 'c']);
    expect(memberChoices(PEOPLE, 'owner', ['c'], '').map((one) => one.userId)).toEqual(['c', 'a', 'b']);
    expect(memberChoices([], 'owner', ['c'], '')).toEqual([]);
  });

  test('the search reads the name and the email, whatever the case', () => {
    expect(memberChoices(PEOPLE, 'owner', [], ' AN ').map((one) => one.userId)).toEqual(['a']);
    expect(memberChoices(PEOPLE, 'owner', [], 'example.com').map((one) => one.userId)).toEqual(['a', 'b']);
    expect(memberChoices(PEOPLE, 'owner', [], 'olga')).toEqual([]);
    expect(memberChoices(PEOPLE, 'owner', [], 'nobody')).toEqual([]);
  });

  test('a person is shown by their name, else their email, else a plain word', () => {
    expect(PEOPLE.slice(1).map(memberLabel)).toEqual(['Ana', 'bob@example.com', 'A member']);
  });

  test('a pick adds or removes one person, and the same people in another order are no change', () => {
    expect(toggledMember(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggledMember(['a', 'b'], 'a')).toEqual(['b']);
    expect(sameMembers(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(sameMembers(['a'], ['a', 'b'])).toBe(false);
    expect(sameMembers([], [])).toBe(true);
  });
});
