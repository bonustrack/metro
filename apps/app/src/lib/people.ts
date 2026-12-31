import type { Member } from '@metro-labs/client/api/organization';
import { isEveryone, ROLE_NAME_MAX, type OrgRole } from '@metro-labs/client/api/roles';
import type { Grant, GrantKind, ItemAccess, MemberItem } from '@metro-labs/client/api/grants';
import { groupAccess, withGroup, type ToolGroup, type ToolPolicy } from '@metro-labs/client/api/policy';
import { accessOfChoice, choiceOfAccess, type PermissionChoice, type PermissionGroup } from './permission-words.js';
import { storeChoice, withStoreChoice } from './memory-stores.js';

export const EVERYONE_LINE = 'Every member, always';

export const PEOPLE_LABEL = 'People';

export const PEOPLE_NOTE = 'Admins always have it.';

export const NOBODY_LINE = 'Only admins have it for now.';

export const WITHOUT_LABEL = 'People without access';

const TURNED_OFF = 'Turned off for this member';

export type SubjectKind = 'everyone' | 'role' | 'member';

export interface PeopleSubject {
  id: string;
  kind: SubjectKind;
  title: string;
  subtitle: string | undefined;
  member: Member | null;
  grant: Grant | null;
}

export interface PeopleSplit {
  granted: PeopleSubject[];
  without: PeopleSubject[];
}

export const byLabel = (a: string, b: string): number => a.localeCompare(b, undefined, { sensitivity: 'base' }) || a.localeCompare(b);

export const memberLabel = (member: Pick<Member, 'name' | 'email' | 'userId'>): string => member.name ?? member.email ?? member.userId;

export const memberSubtitle = (member: Pick<Member, 'name' | 'email'>): string | undefined => (member.name === null ? undefined : (member.email ?? undefined));

export const byMember = (a: Member, b: Member): number => byLabel(memberLabel(a), memberLabel(b));

export const sortRoles = (roles: readonly OrgRole[]): OrgRole[] => [...roles].sort((a, b) => Number(isEveryone(b)) - Number(isEveryone(a)) || byLabel(a.name, b.name));

export function membersWords(count: number): string {
  if (count === 0) return 'No member yet';
  return count === 1 ? '1 member' : `${String(count)} members`;
}

export const roleLine = (role: OrgRole): string => (isEveryone(role) ? EVERYONE_LINE : membersWords(role.members.length));

const listWords = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`);

export const memberRoles = (roles: readonly OrgRole[], membership: string): string[] =>
  roles.filter((role) => !isEveryone(role) && role.members.includes(membership)).map((role) => role.name).sort(byLabel);

export const memberRolesLine = (names: readonly string[]): string | undefined => (names.length === 0 ? undefined : `In ${listWords(names)}`);

export const roleMembers = (role: OrgRole, members: readonly Member[]): Member[] => (isEveryone(role) ? [...members] : members.filter((member) => role.members.includes(member.membershipId))).sort(byMember);

export const roleCandidates = (role: OrgRole, members: readonly Member[]): Member[] => members.filter((member) => !role.members.includes(member.membershipId)).sort(byMember);

export function roleNameProblem(name: string, roles: readonly OrgRole[], editing: string | null = null): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'Give it a name.';
  if (trimmed.length > ROLE_NAME_MAX) return `Use ${String(ROLE_NAME_MAX)} characters at most.`;
  const taken = roles.find((role) => role.id !== editing && role.name.toLowerCase() === trimmed.toLowerCase());
  return taken === undefined ? null : `${taken.name} is already a role.`;
}

export function deleteRoleLines(role: OrgRole): string[] {
  const count = role.members.length;
  const who = count === 0 ? 'It has no member yet.' : `Its ${membersWords(count).toLowerCase()} lose what it shares: the agents, connectors, skills, collections and gateway it is allowed.`;
  return [`This deletes the role “${role.name}”.`, who];
}

function roleSubject(role: OrgRole, grant: Grant | null): PeopleSubject {
  return { id: role.id, kind: isEveryone(role) ? 'everyone' : 'role', title: role.name, subtitle: roleLine(role), member: null, grant };
}

const memberSubject = (member: Member, grant: Grant | null): PeopleSubject => ({ id: member.membershipId, kind: 'member', title: memberLabel(member), subtitle: memberSubtitle(member), member, grant });

function grantedSubject(grant: Grant, roles: readonly OrgRole[], members: readonly Member[]): PeopleSubject {
  const { kind, id } = grant.subject;
  if (kind === 'role') {
    const role = roles.find((one) => one.id === id);
    return role === undefined ? { id, kind: 'role', title: 'Removed role', subtitle: undefined, member: null, grant } : roleSubject(role, grant);
  }
  const member = members.find((one) => one.membershipId === id);
  return member === undefined ? { id, kind: 'member', title: 'Removed member', subtitle: undefined, member: null, grant } : memberSubject(member, grant);
}

const KIND_ORDER: Record<SubjectKind, number> = { everyone: 0, role: 1, member: 2 };

const bySubject = (a: PeopleSubject, b: PeopleSubject): number => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || byLabel(a.title, b.title);

export function splitPeople(grants: readonly Grant[], roles: readonly OrgRole[], members: readonly Member[], blocked: readonly string[] = []): PeopleSplit {
  const held = new Set(grants.map((grant) => grant.subject.id));
  const grantedRoles = roles.filter((role) => held.has(role.id));
  const everyone = grantedRoles.some(isEveryone);
  const off = (id: string): boolean => blocked.includes(id);
  const covered = (member: Member): boolean => !off(member.membershipId) && (everyone || held.has(member.membershipId) || grantedRoles.some((role) => role.members.includes(member.membershipId)));
  const without = [
    ...sortRoles(roles.filter((role) => !held.has(role.id))).map((role) => roleSubject(role, null)),
    ...members.filter((member) => member.role !== 'admin' && !covered(member)).sort(byMember).map((member) => (off(member.membershipId) ? { ...memberSubject(member, grants.find((grant) => grant.subject.id === member.membershipId) ?? null), subtitle: TURNED_OFF } : memberSubject(member, null))),
  ];
  return { granted: grants.filter((grant) => !off(grant.subject.id)).map((grant) => grantedSubject(grant, roles, members)).sort(bySubject), without };
}

export const GRANT_GROUPS: Record<GrantKind, readonly PermissionGroup[]> = { connector: ['read', 'write'], memory: ['read', 'write', 'delete'], skill: [], gateway: [], machine: [], agent: [] };

const toolGroup = (group: PermissionGroup): ToolGroup => (group === 'read' ? 'read' : 'write');

export const grantChoice = (kind: GrantKind, policy: ToolPolicy, group: PermissionGroup): PermissionChoice =>
  kind === 'memory' ? storeChoice(policy, group) : choiceOfAccess(groupAccess(policy, toolGroup(group)));

export const withGrantChoice = (kind: GrantKind, policy: ToolPolicy, group: PermissionGroup, choice: PermissionChoice): ToolPolicy =>
  kind === 'memory' ? withStoreChoice(policy, group, choice) : withGroup(policy, toolGroup(group), accessOfChoice(choice));

export function removeGrantLines(subject: PeopleSubject, item: string): string[] {
  if (subject.kind === 'everyone') return [`Members lose ${item} unless a role or their own access still gives it. Admins keep it.`];
  if (subject.kind === 'role') return [`The members of ${subject.title} lose ${item} unless another role or their own access still gives it.`];
  return [`${subject.title} loses ${item} unless a role still gives it.`];
}

export const itemWords = (kind: GrantKind, name: string): string => (kind === 'gateway' ? 'the gateway' : `“${name}”`);

export const inTableOrder = (members: readonly Member[]): Member[] => [...members].sort((a, b) => Number(a.role === 'admin') - Number(b.role === 'admin') || byMember(a, b));

export function memberReaches(access: ItemAccess, roles: readonly OrgRole[], member: Member): boolean {
  if (member.role === 'admin') return true;
  const mine = new Set([member.membershipId, ...roles.filter((role) => isEveryone(role) || role.members.includes(member.membershipId)).map((role) => role.id)]);
  return !access.blocked.includes(member.membershipId) && access.grants.some((grant) => mine.has(grant.subject.id));
}

export const memberHas = (row: MemberItem | undefined): boolean => row !== undefined && !row.blocked && (row.own || row.roles.length > 0);

export function memberItemLine(row: MemberItem | undefined, roles: readonly OrgRole[]): string | undefined {
  if (row === undefined) return undefined;
  const names = sortRoles(roles.filter((role) => row.roles.includes(role.id))).map((role) => role.name);
  if (row.blocked) return names.length === 0 ? TURNED_OFF : `${TURNED_OFF}, on for ${listWords(names)}`;
  if (names.length > 0) return `Through ${listWords(names)}`;
  return row.own ? 'Given to this member' : undefined;
}
