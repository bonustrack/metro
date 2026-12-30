import { putGrant, type GrantItem, type GrantSubject } from '../src/db/grants.ts';
import type { Database } from '../src/db/client.ts';
import { addRoleMember, insertRole } from '../src/db/roles.ts';
import { memberships, users } from '../src/db/schema.ts';
import { everyoneRole } from './everyone-fixture.ts';
import { bearer } from './identity-helper.ts';

export const BOSS = 'user_01ACCESSBOSS';
export const PLAIN = 'user_01ACCESSPLAIN';
export const SALES = 'user_01ACCESSSALES';
export const DIRECT = 'user_01ACCESSDIRECT';

const seat = (last: string): string => `om_01ACCESS${'0'.repeat(17)}${last}`;

const SEATS: Record<string, string> = { [BOSS]: seat('A'), [PLAIN]: seat('B'), [SALES]: seat('C'), [DIRECT]: seat('D') };

export interface People {
  everyone: GrantSubject;
  sales: GrantSubject;
  direct: GrantSubject;
}

const seatOf = (user: string): string => SEATS[user] ?? '';

export async function seedPeople(db: Database, owner: string): Promise<People> {
  const at = Date.parse('2026-12-09T09:00:00.000Z');
  const everyone = await everyoneRole(db, owner);
  await db.insert(users).values(Object.keys(SEATS).map((id) => ({ id, updatedAt: '2026-12-09T09:00:00.000Z' }))).onConflictDoNothing();
  await db.insert(memberships).values(Object.entries(SEATS).map(([userId, id]) => ({ id, organization: owner, userId, role: userId === BOSS ? ('admin' as const) : ('member' as const), createdAt: at, updatedAt: at })));
  const sales = await insertRole(db, { owner, name: 'Sales', by: BOSS, now: at });
  await addRoleMember(db, sales, seatOf(SALES), BOSS, at);
  return { everyone: { kind: 'role', id: everyone }, sales: { kind: 'role', id: sales }, direct: { kind: 'member', id: seatOf(DIRECT) } };
}

export async function grant(db: Database, owner: string, item: GrantItem, subject: GrantSubject): Promise<void> {
  const policy = item.kind === 'connector' || item.kind === 'memory' ? '{}' : null;
  await putGrant(db, { owner, item, subject, policy, by: BOSS, now: Date.parse('2026-12-09T09:00:00.000Z') });
}

export interface Shared {
  open: string;
  role: string;
  own: string;
  hidden: string;
}

export async function shareFour(db: Database, owner: string, people: People, kind: 'connector' | 'skill' | 'memory' | 'machine' | 'agent', ids: Shared): Promise<void> {
  await grant(db, owner, { kind, id: ids.open }, people.everyone);
  await grant(db, owner, { kind, id: ids.role }, people.sales);
  await grant(db, owner, { kind, id: ids.own }, people.direct);
}

export const asUser = async (user: string, owner: string): Promise<string> => bearer({ sub: user, org_id: owner, role: user === BOSS ? 'admin' : 'member' });

export const sortedIds = (rows: readonly { id: string }[]): string[] => rows.map((row) => row.id).sort();

export function expectedFor(user: string, ids: Shared): string[] {
  if (user === BOSS) return [ids.open, ids.role, ids.own, ids.hidden].sort();
  if (user === SALES) return [ids.open, ids.role].sort();
  if (user === DIRECT) return [ids.open, ids.own].sort();
  return [ids.open];
}
