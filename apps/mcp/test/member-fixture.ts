import { sql } from 'drizzle-orm';
import type { TokenScope } from '@metro-labs/connectors/db/agent-tokens';
import type { Database } from '@metro-labs/connectors/db/database';
import { memberships, users } from '@metro-labs/connectors/db/member-schema';
import { createMemberToken } from '@metro-labs/connectors/db/member-tokens';
import { itemGrants, roleMembers, roles } from '@metro-labs/connectors/db/role-schema';
import { OWNER } from './helpers.ts';

export const ORG_SLUG = 'acme';
export const AT = Date.parse('2026-12-09T09:00:00.000Z');

export const BOSS = 'user_01MEMBERBOSS';
export const PLAIN = 'user_01MEMBERPLAIN';
export const SALES = 'user_01MEMBERSALES';

export const SEATS: Record<string, string> = { [BOSS]: 'om_01MEMBERSEAT0000000000000A', [PLAIN]: 'om_01MEMBERSEAT0000000000000B', [SALES]: 'om_01MEMBERSEAT0000000000000C' };

const NAMES: Record<string, string> = { [BOSS]: 'Bea Boss', [PLAIN]: '', [SALES]: 'Sam Sales' };

const EMAILS: Record<string, string> = { [BOSS]: 'bea@acme.test', [PLAIN]: 'plain@acme.test', [SALES]: 'sam@acme.test' };

export const EVERYONE = 'role_01MEMBEREVERYONE0000000000';
export const SALES_ROLE = 'role_01MEMBERSALESROLE000000000';

export type Subject = { role: string } | { member: string };

export type Item = { connector: string } | { skill: string } | { store: string } | { gateway: true } | { agent: string };

export async function seedPeople(db: Database, owner = OWNER): Promise<void> {
  await db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${owner}, ${ORG_SLUG}, 'now', 'now') ON CONFLICT DO NOTHING`);
  await db
    .insert(users)
    .values(Object.keys(SEATS).map((id) => ({ id, name: NAMES[id] === '' ? null : (NAMES[id] ?? null), email: EMAILS[id] ?? null, updatedAt: '2026-12-09T09:00:00.000Z' })))
    .onConflictDoNothing();
  await db.insert(memberships).values(Object.entries(SEATS).map(([userId, id]) => ({ id, organization: owner, userId, role: userId === BOSS ? ('admin' as const) : ('member' as const), createdAt: AT, updatedAt: AT })));
  await db.insert(roles).values([
    { id: EVERYONE, owner, name: 'Everyone', builtin: 'everyone', createdAt: AT, updatedAt: AT },
    { id: SALES_ROLE, owner, name: 'Sales', createdAt: AT, updatedAt: AT },
  ]);
  await db.insert(roleMembers).values({ role: SALES_ROLE, membership: SEATS[SALES] ?? '', addedAt: AT });
}

let grantCount = 0;

export async function grant(db: Database, item: Item, subject: Subject, policy: string | null = null, owner = OWNER): Promise<void> {
  grantCount += 1;
  await db.insert(itemGrants).values({ id: `grant${String(grantCount).padStart(6, '0')}`, owner, ...item, ...subject, policy, createdAt: AT });
}

export const toEveryone: Subject = { role: EVERYONE };
export const toSales: Subject = { role: SALES_ROLE };
export const toMember = (user: string): Subject => ({ member: SEATS[user] ?? '' });

export async function memberKey(db: Database, user: string, scopes: TokenScope[] = ['connectors'], owner = OWNER): Promise<{ key: string; id: string }> {
  const made = await createMemberToken(db, { owner, membership: SEATS[user] ?? '', label: 'Claude Code', now: AT, scopes });
  return { key: made.token, id: made.row.id };
}
