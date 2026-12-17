import { describe, expect, test } from 'bun:test';
import type { Member } from '@metro-labs/client/api/organization';
import { memberLabel } from '../src/lib/chat-members.ts';

const member = (userId: string, name: string | null, email: string | null = null): Member => ({ membershipId: `m-${userId}`, userId, name, email, picture: null, role: 'member' });

describe('naming a member', () => {
  test('a person is shown by their name, else their email, else a plain word', () => {
    expect([member('a', 'Ana', 'ana@example.com'), member('b', null, 'bob@example.com'), member('c', null)].map(memberLabel)).toEqual(['Ana', 'bob@example.com', 'A member']);
  });
});
