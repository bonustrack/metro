import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../src/db/client.ts';
import { ensureEveryone } from '../src/db/roles.ts';
import { agents, roles } from '../src/db/schema.ts';
import { auth } from './identity-helper.ts';
import { agentsWithoutCollection } from '../src/db/memory-stores.ts';
import { ensureOwnCollection } from '@metro-labs/connectors/db/memory-stores';

const NOW = sql`(extract(epoch FROM clock_timestamp()) * 1000)::bigint`;

export async function everyoneRole(db: Database, owner: string): Promise<string> {
  await db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${owner}, ${owner.toLowerCase()}, 'now', 'now') ON CONFLICT DO NOTHING`);
  await ensureEveryone(db, owner, Date.now());
  const [row] = await db.select({ id: roles.id }).from(roles).where(and(eq(roles.owner, owner), eq(roles.builtin, 'everyone')));
  if (row === undefined) throw new Error('no Everyone role');
  return row.id;
}

export async function ownCollections(db: Database, owner: string, now: number): Promise<void> {
  for (const agent of await agentsWithoutCollection(db, owner)) await ensureOwnCollection(db, owner, agent, now);
}

export async function shareWithEveryone(db: Database, owner: string): Promise<void> {
  const role = await everyoneRole(db, owner);
  await db.execute(sql`INSERT INTO item_grants (id, owner, connector, role, policy, created_by, created_at)
    SELECT substr(md5('grant:connector:' || id), 1, 11), owner, id, ${role}, '{}', 'metro', ${NOW} FROM connectors WHERE owner = ${owner} ON CONFLICT DO NOTHING`);
  await db.execute(sql`INSERT INTO item_grants (id, owner, skill, role, created_by, created_at)
    SELECT substr(md5('grant:skill:' || id), 1, 11), owner, id, ${role}, 'metro', ${NOW} FROM skills WHERE owner = ${owner} ON CONFLICT DO NOTHING`);
  await db.execute(sql`INSERT INTO item_grants (id, owner, store, role, policy, created_by, created_at)
    SELECT substr(md5('grant:memory:' || id), 1, 11), owner, id, ${role}, '{}', 'metro', ${NOW} FROM memory_stores WHERE owner = ${owner} ON CONFLICT DO NOTHING`);
  await db.execute(sql`INSERT INTO item_grants (id, owner, gateway, role, created_by, created_at)
    VALUES (substr(md5('grant:gateway:' || ${owner}), 1, 11), ${owner}, true, ${role}, 'metro', ${NOW}) ON CONFLICT DO NOTHING`);
}

export async function sharedMember(db: Database, owner: string): Promise<string> {
  await shareWithEveryone(db, owner);
  return auth(owner, 'member');
}

export async function openAgents(db: Database): Promise<void> {
  const owners = await db.selectDistinct({ owner: agents.owner }).from(agents);
  for (const { owner } of owners) {
    const role = await everyoneRole(db, owner);
    await db.execute(sql`INSERT INTO item_grants (id, owner, agent, role, created_by, created_at)
      SELECT substr(md5('grant:agent:' || id), 1, 11), owner, id, ${role}, 'metro', ${NOW} FROM agents WHERE owner = ${owner} ON CONFLICT DO NOTHING`);
  }
}
