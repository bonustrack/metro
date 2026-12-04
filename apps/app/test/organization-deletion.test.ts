import { describe, expect, test } from 'bun:test';
import type { OrganizationDeletion } from '@metro-labs/client/api/admin';
import { heldLines, memberTitle, organizationLabel } from '../src/lib/organization-deletion.ts';

const view = (name: string | null): OrganizationDeletion => ({
  organization: { id: 'org_01KGONE00000000000000000', slug: 'snapshot-labs', name },
  deletable: true,
  reason: null,
  members: [],
  agents: [],
  counts: {},
});

describe('what deleting an organization removes, in plain words', () => {
  test('only what it holds is listed, in a fixed order, members and agents left to their own rows', () => {
    expect(heldLines({ agents: 0, memberships: 3, chats: 2, connectors: 1, model_connections: 0, aws_connections: 1 })).toEqual([
      { key: 'connectors', label: 'Connectors', count: 1 },
      { key: 'chats', label: 'Chats', count: 2 },
      { key: 'aws_connections', label: 'AWS connections', count: 1 },
    ]);
    expect(heldLines({ memberships: 2 })).toEqual([]);
  });

  test('a table the page has no words for yet is counted as other records', () => {
    expect(heldLines({ skills: 1, new_table: 4, another: 1 })).toEqual([
      { key: 'skills', label: 'Skills', count: 1 },
      { key: 'other', label: 'Other records', count: 5 },
    ]);
  });

  test('the organization is named by its name, else its slug, and a member by email, else name', () => {
    expect(organizationLabel(view('Snapshot Labs'))).toBe('Snapshot Labs');
    expect(organizationLabel(view(null))).toBe('snapshot-labs');
    expect(memberTitle({ email: 'ana@example.com', name: 'Ana', role: 'admin' })).toBe('ana@example.com');
    expect(memberTitle({ email: null, name: 'Ana', role: 'admin' })).toBe('Ana');
    expect(memberTitle({ email: null, name: null, role: 'member' })).toBe('Member without an email');
  });
});
