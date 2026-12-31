import type { Chat, ChatAccess, ChatChange, ChatRoleSeat } from '@metro-labs/client/api/chats';
import type { Member } from '@metro-labs/client/api/organization';
import type { OrgRole } from '@metro-labs/client/api/roles';
import { cleanGuestEmail, guestInputs } from './shared-chat.js';

interface Picked {
  id: string;
  label: string;
  note: string;
  checked: boolean;
}

export type ShareMatch = (Picked & { kind: 'agent'; seed: string; picture: string | null }) | (Picked & { kind: 'member'; picture: string | null }) | (Picked & { kind: 'role' | 'guest' });

export interface AgentChoice {
  id: string;
  name: string;
  seed: string;
  avatar: string | null;
}

export interface ShareChoices {
  agents?: readonly AgentChoice[];
  members: readonly Member[];
  roles: readonly OrgRole[];
}

export interface ShareDraft {
  agents: string[];
  members: string[];
  roles: string[];
  guests: string[];
}

export type OrgChoice = 'none' | 'read' | 'write';

export const ACCESS_WORDS: Record<ChatAccess, string> = { write: 'Can write', read: 'Can read' };

export const memberLabel = (member: Pick<Member, 'name' | 'email'>): string => member.name ?? member.email ?? 'A member';

const peopleCount = (count: number): string => (count === 1 ? '1 person' : `${String(count)} people`);

export const roleNote = (role: Pick<OrgRole, 'members'> | undefined): string => (role === undefined ? 'Role' : `Role · ${peopleCount(role.members.length)}`);

export const draftOf = (chat: Chat): ShareDraft => ({
  agents: chat.agents,
  members: chat.members.filter((id) => id !== chat.createdBy),
  roles: chat.roles.map((role) => role.id),
  guests: chat.guests.map((guest) => guest.email),
});

const GUEST_NOTE = 'Guest from outside the organization';

function guestMatches(chat: Chat, members: readonly Member[], draft: ShareDraft, lead: ShareDraft, query: string): ShareMatch[] {
  if (!chat.share) return [];
  const known = [...new Set([...lead.guests, ...draft.guests])];
  const listed: ShareMatch[] = known.filter((email) => email.includes(query)).map((email) => ({ kind: 'guest', id: email, label: email, note: GUEST_NOTE, checked: draft.guests.includes(email) }));
  const email = cleanGuestEmail(query);
  if (email === null || known.includes(email) || members.some((member) => member.email?.toLowerCase() === email)) return listed;
  return [...listed, { kind: 'guest', id: email, label: email, note: 'Invite as a guest from outside the organization', checked: false }];
}

const leadFirst = <T extends ShareMatch>(matches: T[], lead: readonly string[]): [T[], T[]] => [matches.filter((match) => lead.includes(match.id)), matches.filter((match) => !lead.includes(match.id))];

export function shareMatches(chat: Chat, { agents = [], members, roles }: ShareChoices, draft: ShareDraft, lead: ShareDraft, typed: string): ShareMatch[] {
  const query = typed.trim().toLowerCase();
  const has = (text: string | null): boolean => text !== null && text.toLowerCase().includes(query);
  const bots: ShareMatch[] = agents
    .filter((agent) => has(agent.name))
    .map((agent) => ({ kind: 'agent', id: agent.id, label: agent.name, note: 'Agent', seed: agent.seed, picture: agent.avatar, checked: draft.agents.includes(agent.id) }));
  const groups: ShareMatch[] = (chat.roleSharing ? roles : [])
    .filter((role) => role.builtin === null && has(role.name))
    .map((role) => ({ kind: 'role', id: role.id, label: role.name, note: roleNote(role), checked: draft.roles.includes(role.id) }));
  const people: ShareMatch[] = members
    .filter((member) => member.userId !== chat.createdBy && (has(member.name) || has(member.email)))
    .map((member) => ({ kind: 'member', id: member.userId, label: memberLabel(member), note: member.name === null ? 'Member' : (member.email ?? 'Member'), picture: member.picture, checked: draft.members.includes(member.userId) }));
  const [inBots, otherBots] = leadFirst(bots, lead.agents);
  const [inGroups, otherGroups] = leadFirst(groups, lead.roles);
  const [inPeople, otherPeople] = leadFirst(people, lead.members);
  const [inGuests, otherGuests] = leadFirst(guestMatches(chat, members, draft, lead, query), lead.guests);
  return [...inBots, ...inPeople, ...inGroups, ...inGuests, ...otherBots, ...otherGroups, ...otherPeople, ...otherGuests];
}

const flipped = (list: readonly string[], id: string): string[] => (list.includes(id) ? list.filter((one) => one !== id) : [...list, id]);

const oneLeft = (next: string[], now: string[]): string[] => (next.length === 0 ? now : next);

export const toggledShare = (draft: ShareDraft, match: Pick<ShareMatch, 'kind' | 'id'>): ShareDraft => ({
  agents: match.kind === 'agent' ? oneLeft(flipped(draft.agents, match.id), draft.agents) : draft.agents,
  members: match.kind === 'member' ? flipped(draft.members, match.id) : draft.members,
  roles: match.kind === 'role' ? flipped(draft.roles, match.id) : draft.roles,
  guests: match.kind === 'guest' ? flipped(draft.guests, match.id) : draft.guests,
});

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id) => b.includes(id));

export function draftChange(chat: Chat, draft: ShareDraft): ChatChange | null {
  const now = draftOf(chat);
  const change: ChatChange = {
    ...(same(now.agents, draft.agents) ? {} : { agents: draft.agents }),
    ...(same(now.members, draft.members) ? {} : { members: draft.members }),
    ...(same(now.roles, draft.roles) ? {} : { roles: draft.roles.map((id) => ({ id, access: chat.roles.find((role) => role.id === id)?.access ?? 'write' })) }),
    ...(same(now.guests, draft.guests) ? {} : { guests: draft.guests.map((email) => ({ email, access: chat.guests.find((guest) => guest.email === email)?.access ?? 'read' })) }),
  };
  return Object.keys(change).length === 0 ? null : change;
}

const without = (list: readonly string[], id: string): string[] => list.filter((one) => one !== id);

const roleInputs = (roles: readonly ChatRoleSeat[]): Pick<ChatRoleSeat, 'id' | 'access'>[] => roles.map(({ id, access }) => ({ id, access }));

export const memberSeat = (chat: Chat, id: string, access: ChatAccess | null): ChatChange =>
  access === null
    ? { members: without(chat.members, id), readers: without(chat.readers, id) }
    : { members: chat.members, readers: access === 'read' ? [...without(chat.readers, id), id] : without(chat.readers, id) };

export const roleSeat = (chat: Chat, id: string, access: ChatAccess | null): ChatChange => ({
  roles: roleInputs(chat.roles).flatMap((seat) => (seat.id !== id ? [seat] : access === null ? [] : [{ id, access }])),
});

export const guestSeat = (chat: Chat, id: string, access: ChatAccess | null): ChatChange => ({
  guests: guestInputs(chat.guests.flatMap((guest) => (guest.id !== id ? [guest] : access === null ? [] : [{ ...guest, access }]))),
});

export const orgChoiceOf = (chat: Pick<Chat, 'shared' | 'orgAccess'>): OrgChoice => (chat.shared === 'organization' ? chat.orgAccess : 'none');

export const orgChange = (choice: OrgChoice): ChatChange => (choice === 'none' ? { shared: 'private' } : { shared: 'organization', orgAccess: choice });
