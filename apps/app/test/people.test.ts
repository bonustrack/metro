import { describe, expect, test } from 'bun:test';
import type { Grant, MemberItem } from '@metro-labs/client/api/grants';
import type { Member } from '@metro-labs/client/api/organization';
import type { OrgRole } from '@metro-labs/client/api/roles';
import {
  deleteRoleLines, grantChoice, inTableOrder, itemWords, memberHas, memberItemLine, memberLabel, memberReaches, memberRoles, memberRolesLine, membersWords, removeGrantLines, roleCandidates, roleLine, roleMembers, roleNameProblem, sortRoles, splitPeople, withGrantChoice,
} from '../src/lib/people.ts';

const member = (id: string, name: string | null, email: string | null, role: Member['role'] = 'member'): Member => ({ membershipId: id, userId: `user_${id}`, email, name, picture: null, role });
const role = (id: string, name: string, members: string[] = [], builtin: OrgRole['builtin'] = null): OrgRole => ({ id, name, builtin, members, createdAt: 1 });
const grant = (kind: 'role' | 'member', id: string, policy: Grant['policy'] = {}): Grant => ({ subject: { kind, id }, policy, createdAt: 1 });

const LESS = member('om_less', 'Less', 'less@stage.box', 'admin');
const ANN = member('om_ann', 'Ann', 'ann@stage.box');
const BOB = member('om_bob', null, 'bob@stage.box');
const ZOE = member('om_zoe', 'zoe', null);
const MEMBERS = [LESS, ZOE, BOB, ANN];
const EVERYONE = role('role_everyone', 'Everyone', [], 'everyone');
const SALES = role('role_sales', 'Sales', ['om_ann', 'om_less']);
const DESIGN = role('role_design', 'design', []);
const ROLES = [SALES, DESIGN, EVERYONE];

describe('roles and their words', () => {
  test('Everyone comes first, then the roles by name without case', () => {
    expect(sortRoles(ROLES).map((one) => one.name)).toEqual(['Everyone', 'design', 'Sales']);
    expect(ROLES.map((one) => one.name)).toEqual(['Sales', 'design', 'Everyone']);
  });

  test('a role reads as its member count, Everyone as every member', () => {
    expect([roleLine(EVERYONE), roleLine(SALES), roleLine(DESIGN), membersWords(1)]).toEqual(['Every member, always', '2 members', 'No member yet', '1 member']);
  });

  test('a member reads as their name, else their email, and lists the roles they are in', () => {
    expect(MEMBERS.map(memberLabel)).toEqual(['Less', 'zoe', 'bob@stage.box', 'Ann']);
    const roles = [...ROLES, role('role_ops', 'Ops', ['om_ann']), role('role_art', 'Art', ['om_ann'])];
    expect(memberRoles(roles, 'om_ann')).toEqual(['Art', 'Ops', 'Sales']);
    expect(memberRolesLine(memberRoles(roles, 'om_ann'))).toBe('In Art, Ops and Sales');
    expect(memberRolesLine(['Sales', 'Ops'])).toBe('In Sales and Ops');
    expect(memberRolesLine(['Sales'])).toBe('In Sales');
    expect(memberRolesLine(memberRoles(roles, 'om_bob'))).toBeUndefined();
  });

  test('a role page lists its members by name, and offers everyone else', () => {
    expect(roleMembers(SALES, MEMBERS).map(memberLabel)).toEqual(['Ann', 'Less']);
    expect(roleCandidates(SALES, MEMBERS).map(memberLabel)).toEqual(['bob@stage.box', 'zoe']);
    expect(roleMembers(EVERYONE, MEMBERS)).toHaveLength(4);
  });

  test('a name is checked before the call, without case and against the other roles only', () => {
    expect(roleNameProblem('  ', ROLES)).toBe('Give it a name.');
    expect(roleNameProblem('x'.repeat(65), ROLES)).toBe('Use 64 characters at most.');
    expect(roleNameProblem(' everyone ', ROLES)).toBe('Everyone is already a role.');
    expect(roleNameProblem('SALES', ROLES)).toBe('Sales is already a role.');
    expect(roleNameProblem('Sales', ROLES, SALES.id)).toBeNull();
    expect(roleNameProblem('Support', ROLES)).toBeNull();
  });

  test('deleting a role says who loses what it shares', () => {
    expect(deleteRoleLines(SALES)).toEqual(['This deletes the role “Sales”.', 'Its 2 members lose what it shares: the agents, connectors, skills, collections and gateway it is allowed.']);
    expect(deleteRoleLines(DESIGN)[1]).toBe('It has no member yet.');
  });
});

describe('who can use an item', () => {
  test('granted subjects come Everyone first, then roles, then members, and an unknown one stays removable', () => {
    const grants = [grant('member', 'om_bob'), grant('role', 'role_sales'), grant('role', 'role_everyone'), grant('member', 'om_gone'), grant('member', 'om_ann')];
    const { granted } = splitPeople(grants, ROLES, MEMBERS);
    expect(granted.map((one) => [one.kind, one.title])).toEqual([['everyone', 'Everyone'], ['role', 'Sales'], ['member', 'Ann'], ['member', 'bob@stage.box'], ['member', 'Removed member']]);
    expect(granted.map((one) => one.subtitle)).toEqual(['Every member, always', '2 members', 'ann@stage.box', undefined, undefined]);
    expect(granted.every((one) => one.grant !== null)).toBe(true);
  });

  test('without access lists Everyone, the other roles, then the members with no way in, never an admin', () => {
    const none = splitPeople([], ROLES, MEMBERS);
    expect(none.granted).toEqual([]);
    expect(none.without.map((one) => one.title)).toEqual(['Everyone', 'design', 'Sales', 'Ann', 'bob@stage.box', 'zoe']);
    const sales = splitPeople([grant('role', 'role_sales'), grant('member', 'om_bob')], ROLES, MEMBERS);
    expect(sales.without.map((one) => one.title)).toEqual(['Everyone', 'design', 'zoe']);
    const everyone = splitPeople([grant('role', 'role_everyone')], ROLES, MEMBERS);
    expect(everyone.without.map((one) => one.title)).toEqual(['design', 'Sales']);
    expect(everyone.without.every((one) => one.grant === null)).toBe(true);
  });

  test('a collection grant has Read, Write and Delete, a connector grant Read and Write, Block stored as deny', () => {
    const policy = { write: 'ask' as const, tools: { delete: 'deny' as const } };
    expect((['read', 'write', 'delete'] as const).map((group) => grantChoice('memory', policy, group))).toEqual(['allow', 'ask', 'block']);
    expect(withGrantChoice('memory', {}, 'delete', 'ask')).toEqual({ tools: { delete: 'ask' } });
    expect(withGrantChoice('memory', policy, 'read', 'block')).toEqual({ ...policy, read: 'deny' });
    expect((['read', 'write'] as const).map((group) => grantChoice('connector', { read: 'deny' }, group))).toEqual(['block', 'allow']);
    expect(withGrantChoice('connector', { read: 'deny' }, 'write', 'ask')).toEqual({ read: 'deny', write: 'ask' });
  });

  test('removing a grant names who loses the item', () => {
    const [everyone, sales, ann] = splitPeople([grant('role', 'role_everyone'), grant('role', 'role_sales'), grant('member', 'om_ann')], ROLES, MEMBERS).granted;
    if (everyone === undefined || sales === undefined || ann === undefined) throw new Error('fixture');
    const item = itemWords('connector', 'Notion');
    expect(item).toBe('“Notion”');
    expect(itemWords('gateway', 'Gateway')).toBe('the gateway');
    expect(removeGrantLines(everyone, item)).toEqual(['Members lose “Notion” unless a role or their own access still gives it. Admins keep it.']);
    expect(removeGrantLines(sales, item)).toEqual(['The members of Sales lose “Notion” unless another role or their own access still gives it.']);
    expect(removeGrantLines(ann, item)).toEqual(['Ann loses “Notion” unless a role still gives it.']);
  });
});

describe('what one member can use', () => {
  const row = (over: Partial<MemberItem>): MemberItem => ({ item: { kind: 'agent', id: 'agent000001' }, own: false, roles: [], blocked: false, ...over });

  test('a member turned off is listed without access, whatever a role gives', () => {
    const { without } = splitPeople([grant('role', 'role_everyone')], ROLES, MEMBERS, ['om_ann']);
    expect(without.map((one) => [one.title, one.subtitle])).toEqual([['design', 'No member yet'], ['Sales', '2 members'], ['Ann', 'Turned off for this member']]);
  });

  test('a member turned off with a rule of their own is listed once, and keeps the rule for later', () => {
    const { granted, without } = splitPeople([grant('member', 'om_ann', { write: 'ask' })], ROLES, MEMBERS, ['om_ann']);
    expect(granted).toEqual([]);
    expect(without.find((one) => one.id === 'om_ann')).toMatchObject({ subtitle: 'Turned off for this member', grant: { policy: { write: 'ask' } } });
  });

  test('a switch is on through a role or an own grant, and off wins over both', () => {
    expect([undefined, row({}), row({ own: true }), row({ roles: ['role_sales'] }), row({ roles: ['role_everyone'], blocked: true })].map(memberHas)).toEqual([false, false, true, true, false]);
  });

  test('the table says who reaches an agent: an admin always, a role or an own grant, and off wins', () => {
    const reaches = (grants: Grant[], blocked: string[] = []): string[] => MEMBERS.filter((one) => memberReaches({ grants, blocked }, ROLES, one)).map(memberLabel);
    expect(reaches([])).toEqual(['Less']);
    expect(reaches([grant('role', 'role_sales')])).toEqual(['Less', 'Ann']);
    expect(reaches([grant('member', 'om_bob')])).toEqual(['Less', 'bob@stage.box']);
    expect(reaches([grant('role', 'role_everyone'), grant('member', 'om_ann')], ['om_ann', 'om_less'])).toEqual(['Less', 'zoe', 'bob@stage.box']);
    expect(reaches([grant('role', 'role_gone')])).toEqual(['Less']);
    expect(inTableOrder(MEMBERS).map(memberLabel)).toEqual(['Ann', 'bob@stage.box', 'zoe', 'Less']);
  });

  test('the line says where the access comes from', () => {
    const line = (over: Partial<MemberItem>): string | undefined => memberItemLine(row(over), ROLES);
    expect(memberItemLine(undefined, ROLES)).toBeUndefined();
    expect(line({})).toBeUndefined();
    expect(line({ own: true })).toBe('Given to this member');
    expect(line({ own: true, roles: ['role_sales', 'role_everyone'] })).toBe('Through Everyone and Sales');
    expect(line({ blocked: true })).toBe('Turned off for this member');
    expect(line({ blocked: true, roles: ['role_everyone'] })).toBe('Turned off for this member, on for Everyone');
  });
});
