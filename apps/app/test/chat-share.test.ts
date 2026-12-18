import { describe, expect, test } from 'bun:test';
import { toChat, type Chat } from '@metro-labs/client/api/chats';
import type { Member } from '@metro-labs/client/api/organization';
import type { OrgRole } from '@metro-labs/client/api/roles';
import { draftChange, draftOf, guestSeat, memberLabel, memberSeat, orgChange, orgChoiceOf, roleNote, roleSeat, shareMatches, toggledShare, type ShareDraft } from '../src/lib/chat-share.ts';

const member = (userId: string, name: string | null, email: string | null): Member => ({ membershipId: `om_${userId}`, userId, name, email, picture: null, role: 'member' });
const role = (id: string, name: string, members: string[] = [], builtin: 'everyone' | null = null): OrgRole => ({ id, name, builtin, members, createdAt: 1 });

const members = [member('ann', 'Ann Owner', 'ann@acme.test'), member('bob', 'Bob', 'bob@acme.test'), member('carol', null, 'carol@acme.test'), member('dan', 'Dan', 'dan@acme.test')];
const roles = [role('r_all', 'Everyone', [], 'everyone'), role('r_sales', 'Sales', ['om_bob', 'om_carol']), role('r_design', 'Design', ['om_dan'])];
const choices = { members, roles };

const chat = (over: Record<string, unknown> = {}): Chat =>
  toChat({ id: 'c1', createdBy: 'ann', members: ['bob'], readers: ['bob'], roles: [{ id: 'r_design', name: 'Design', access: 'read' }], guests: [{ id: 'g1', email: 'gina@out.test', access: 'read' }], share: true, ...over });

const draft = (over: Partial<ShareDraft> = {}, on = chat()): ShareDraft => ({ ...draftOf(on), ...over });
const found = (typed: string, on = chat(), now = draftOf(on)): string[] => shareMatches(on, choices, now, draftOf(on), typed).map((match) => `${match.checked ? '+' : '-'}${match.kind}:${match.id}`);

describe('what the picker offers', () => {
  test('who is in the chat comes first and is checked, then roles, then members, never the starter or Everyone', () => {
    expect(found('')).toEqual(['+member:bob', '+role:r_design', '+guest:gina@out.test', '-role:r_sales', '-member:carol', '-member:dan']);
    expect(found('  ')).toEqual(found(''));
    expect(found('SALES')).toEqual(['-role:r_sales']);
    expect(found('everyone')).toEqual([]);
    expect(found('ann')).toEqual([]);
    expect(found('carol@')).toEqual(['-member:carol']);
    expect(found('acme')).toEqual(['+member:bob', '-member:carol', '-member:dan']);
  });

  test('a pick keeps its place while the picker is open, and shows its new state', () => {
    expect(found('', chat(), draft({ members: ['dan'], roles: [] }))).toEqual(['-member:bob', '-role:r_design', '+guest:gina@out.test', '-role:r_sales', '-member:carol', '+member:dan']);
  });

  test('a full email outside the organization is offered as a guest, to an admin only', () => {
    expect(found(' New.Person@Out.test ')).toEqual(['-guest:new.person@out.test']);
    expect(found('new@out.test', chat(), draft({ guests: ['gina@out.test', 'new@out.test'] }))).toEqual(['+guest:new@out.test']);
    expect(found('gina@out.test')).toEqual(['+guest:gina@out.test']);
    expect(found('x@out.test', chat({ share: false }))).toEqual([]);
    expect(found('', chat({ share: false }))).toEqual(['+member:bob', '+role:r_design', '-role:r_sales', '-member:carol', '-member:dan']);
    expect(found('dan@acme.test')).toEqual(['-member:dan']);
    expect(found('not an email@')).toEqual([]);
  });

  test('roles are offered only when the server can share with them', () => {
    expect(found('sales', toChat({ id: 'c1', createdBy: 'ann' }))).toEqual([]);
  });

  test('a role says how many people it holds', () => {
    expect(roleNote(roles[1])).toBe('Role · 2 people');
    expect(roleNote(roles[2])).toBe('Role · 1 person');
    expect(roleNote(undefined)).toBe('Role');
  });
});

describe('what the picker saves when it closes', () => {
  test('a pick adds or removes one member, role or guest', () => {
    expect(toggledShare(draft(), { kind: 'member', id: 'dan' })).toEqual(draft({ members: ['bob', 'dan'] }));
    expect(toggledShare(draft(), { kind: 'member', id: 'bob' })).toEqual(draft({ members: [] }));
    expect(toggledShare(draft(), { kind: 'role', id: 'r_sales' })).toEqual(draft({ roles: ['r_design', 'r_sales'] }));
    expect(toggledShare(draft(), { kind: 'guest', id: 'gina@out.test' })).toEqual(draft({ guests: [] }));
  });

  test('nothing is sent when nothing changed, whatever the order', () => {
    expect(draftChange(chat(), draft())).toBeNull();
    expect(draftChange(chat({ members: ['bob', 'dan'] }), draft({ members: ['dan', 'bob'] }))).toBeNull();
    expect(draftChange(chat({ members: ['ann', 'bob'] }), draft({ members: ['bob'] }))).toBeNull();
  });

  test('only what changed is sent: new members and roles write, a new guest reads, levels already set stay', () => {
    expect(draftChange(chat(), draft({ members: ['bob', 'dan'] }))).toEqual({ members: ['bob', 'dan'] });
    expect(draftChange(chat(), draft({ roles: ['r_design', 'r_sales'] }))).toEqual({ roles: [{ id: 'r_design', access: 'read' }, { id: 'r_sales', access: 'write' }] });
    expect(draftChange(chat(), draft({ guests: ['gina@out.test', 'new@out.test'] }))).toEqual({ guests: [{ email: 'gina@out.test', access: 'read' }, { email: 'new@out.test', access: 'read' }] });
    expect(draftChange(chat(), draft({ members: [], roles: [], guests: [] }))).toEqual({ members: [], roles: [], guests: [] });
  });
});

describe('what a change in the share dialog sends', () => {
  test('a person or a role changes level or leaves', () => {
    expect(memberSeat(chat(), 'bob', 'write')).toEqual({ members: ['bob'], readers: [] });
    expect(memberSeat(chat({ members: ['bob', 'dan'], readers: [] }), 'dan', 'read')).toEqual({ members: ['bob', 'dan'], readers: ['dan'] });
    expect(memberSeat(chat(), 'bob', null)).toEqual({ members: [], readers: [] });
    expect(roleSeat(chat(), 'r_design', 'write')).toEqual({ roles: [{ id: 'r_design', access: 'write' }] });
    expect(roleSeat(chat(), 'r_design', null)).toEqual({ roles: [] });
    expect(guestSeat(chat(), 'g1', null)).toEqual({ guests: [] });
    expect(guestSeat(chat(), 'g1', 'write')).toEqual({ guests: [{ email: 'gina@out.test', access: 'write' }] });
    const two = chat({ guests: [{ id: 'g1', email: 'gina@out.test', access: 'write' }, { id: 'g2', email: 'hal@out.test', access: 'read' }] });
    expect(guestSeat(two, 'g1', 'read')).toEqual({ guests: [{ email: 'gina@out.test', access: 'read' }, { email: 'hal@out.test', access: 'read' }] });
    expect(guestSeat(two, 'g2', null)).toEqual({ guests: [{ email: 'gina@out.test', access: 'write' }] });
  });

  test('the organization has no access, reads or writes', () => {
    expect(orgChoiceOf(chat())).toBe('none');
    expect(orgChoiceOf(chat({ shared: 'organization' }))).toBe('write');
    expect(orgChoiceOf(chat({ shared: 'organization', orgAccess: 'read' }))).toBe('read');
    expect(orgChoiceOf(chat({ shared: 'private', orgAccess: 'read' }))).toBe('none');
    expect(orgChange('none')).toEqual({ shared: 'private' });
    expect(orgChange('read')).toEqual({ shared: 'organization', orgAccess: 'read' });
    expect(orgChange('write')).toEqual({ shared: 'organization', orgAccess: 'write' });
  });
});

describe('naming a member', () => {
  test('a person is shown by their name, else their email, else a plain word', () => {
    expect([member('a', 'Ana', 'ana@example.com'), member('b', null, 'bob@example.com'), member('c', null, null)].map(memberLabel)).toEqual(['Ana', 'bob@example.com', 'A member']);
  });
});
