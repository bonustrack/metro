import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { CHAT_GUESTS_MAX, CHAT_ROLES_MAX, ownRoles, type ChatAccess, type NewSeat, type RoleSeat } from '../db/chat-seats.js';
import { membersAmong } from '../db/chats.js';
import { cleanEmail, userForEmail } from '../db/user-rows.js';
import { validMembers, type Caller, type ChatsDeps, type OpenChat } from './read.js';

const GUESTS_SHAPE = `guests must be a list of at most ${String(CHAT_GUESTS_MAX)} {email, access}, where access is read or write`;

const accessOf = (value: unknown): ChatAccess | null => (value === 'read' || value === 'write' ? value : null);

function readersOf(value: unknown): Set<string> {
  if (!Array.isArray(value) || !value.every((user): user is string => typeof user === 'string')) throw new ApiError('readers must be a list of user ids', 400);
  return new Set(value);
}

export async function memberSeats(deps: ChatsDeps, caller: Caller, open: OpenChat, input: Record<string, unknown>): Promise<NewSeat[] | undefined> {
  if (input.members === undefined && input.readers === undefined) return undefined;
  const inside = open.seats.filter((seat) => !seat.guest);
  const members = input.members === undefined ? inside.map((seat) => seat.user) : await validMembers(deps, caller.owner, open.row.createdBy, input.members, open.members);
  const readers = input.readers === undefined ? new Set(inside.filter((seat) => seat.access === 'read').map((seat) => seat.user)) : readersOf(input.readers);
  return members.map((user) => ({ user, access: readers.has(user) ? 'read' : 'write' }));
}

interface Invited {
  email: string;
  access: ChatAccess;
}

function invitedOf(value: unknown): Invited[] {
  if (!Array.isArray(value) || value.length > CHAT_GUESTS_MAX) throw new ApiError(GUESTS_SHAPE, 400);
  const byEmail = new Map<string, ChatAccess>();
  for (const raw of value) {
    const access = accessOf(isRecord(raw) ? raw.access : undefined);
    if (!isRecord(raw) || access === null) throw new ApiError(GUESTS_SHAPE, 400);
    byEmail.set(cleanEmail(raw.email), access);
  }
  return [...byEmail].map(([email, access]) => ({ email, access }));
}

export async function guestSeats(deps: ChatsDeps, caller: Caller, open: OpenChat, value: unknown, now: number): Promise<NewSeat[] | undefined> {
  if (value === undefined) return undefined;
  const invited = invitedOf(value);
  const seats: (NewSeat & { email: string })[] = [];
  for (const { email, access } of invited) seats.push({ user: (await userForEmail(deps.db(), email, now)).id, access, email });
  const inside = await membersAmong(deps.db(), caller.owner, seats.map((seat) => seat.user));
  const member = seats.find((seat) => inside.has(seat.user) || seat.user === open.row.createdBy);
  if (member !== undefined) throw new ApiError(`${member.email} is already in this organization. Add them as a member of the chat instead.`, 400);
  return seats.map(({ user, access }) => ({ user, access }));
}

const ROLES_SHAPE = `roles must be a list of at most ${String(CHAT_ROLES_MAX)} {id, access}, where access is read or write`;

function wantedRoles(value: unknown): Map<string, ChatAccess> {
  if (!Array.isArray(value) || value.length > CHAT_ROLES_MAX) throw new ApiError(ROLES_SHAPE, 400);
  const wanted = new Map<string, ChatAccess>();
  for (const raw of value) {
    const access = accessOf(isRecord(raw) ? raw.access : undefined);
    if (!isRecord(raw) || typeof raw.id !== 'string' || access === null) throw new ApiError(ROLES_SHAPE, 400);
    wanted.set(raw.id, access);
  }
  return wanted;
}

export async function roleSeats(deps: ChatsDeps, caller: Caller, value: unknown): Promise<RoleSeat[] | undefined> {
  if (value === undefined) return undefined;
  const wanted = wantedRoles(value);
  const names = await ownRoles(deps.db(), caller.owner, [...wanted.keys()]);
  if (names.size !== wanted.size) throw new ApiError('Every role must be a role of this organization. For everyone, use the access of the organization.', 400);
  return [...wanted].map(([role, access]) => ({ role, name: names.get(role) ?? '', access }));
}

export function orgAccessOf(value: unknown): ChatAccess | undefined {
  if (value === undefined) return undefined;
  const access = accessOf(value);
  if (access === null) throw new ApiError('orgAccess must be read or write', 400);
  return access;
}
