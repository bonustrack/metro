import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { ApiError } from '@metro-labs/http/api-error';
import { isRecord } from '@metro-labs/core/is-record';
import { getDb, type Database } from './client.js';
import { isUniqueViolation } from '@metro-labs/connectors/db/errors';
import { newId, parseId } from '@metro-labs/core/ids';
import { agents, awsConnections, awsExternalIds, mcpCalls, modelCalls } from './schema.js';
import { connectionJoin, externalIdJoin, placedColumns, placementOf } from './aws.js';
import { leaveOrganization } from '@metro-labs/connectors/db/agent-keys';
import { ensureOwnCollection } from '@metro-labs/connectors/db/memory-stores';
import { dropAgentChats } from './chats.js';
import { dropAgentRoutines } from './routines.js';
import { carryAgentSessions } from './agent-sessions.js';
import { dropAgentSkills } from './skills.js';
import type { AwsAccount } from '../aws/access.js';
import { agentKindOf, parseServerHost, parseServerName, type AgentKind, type ServerEntry } from '../server-types.js';
import { parseAvatar, storedAvatar } from '../avatar.js';
import { parseSlug, slugify, withSuffix } from '../slug.js';
import { isOrganizationId, type Session } from '@metro-labs/http/user-token';
import type { Directory } from '../auth/directory.js';

class ServerListError extends ApiError {}

export const missing = (): ServerListError => new ServerListError('no such server', 404);

export function ownerOf(subject: string): string {
  if (!isOrganizationId(subject)) throw new ServerListError('the agent list belongs to an organization; sign in first', 403);
  return subject;
}

export function idOf(raw: string): string {
  const id = parseId(raw);
  if (id === null) throw missing();
  return id;
}

interface Row {
  id: string;
  kind: string;
  host: string | null;
  name: string | null;
  addedAt: string;
  instanceId: string | null;
  launchedAt: string | null;
  avatar: string | null;
  slug: string | null;
  awsConnection: string | null;
}

const entryOf = (row: Row): ServerEntry => ({
  id: row.id,
  kind: agentKindOf(row.kind),
  host: row.host,
  name: row.name,
  addedAt: row.addedAt,
  instanceId: row.instanceId,
  launchedAt: row.launchedAt,
  avatar: row.avatar,
  slug: row.slug,
  awsConnection: row.awsConnection,
});

const columns = {
  id: agents.id,
  kind: agents.kind,
  host: agents.host,
  name: agents.name,
  addedAt: agents.addedAt,
  instanceId: agents.instanceId,
  launchedAt: agents.launchedAt,
  avatar: agents.avatar,
  slug: agents.slug,
  awsConnection: agents.awsConnection,
};

const SLUG_TRIES = 50;
const slugTaken = (): ServerListError => new ServerListError('another agent in this organization already has that slug', 409);

async function freeSlug(owner: string, base: string): Promise<string> {
  const rows = await getDb().select({ slug: agents.slug }).from(agents).where(eq(agents.owner, owner));
  const taken = new Set(rows.map((r) => r.slug));
  const first = slugify(base);
  for (let n = 1; n <= SLUG_TRIES; n += 1) {
    const candidate = n === 1 ? first : withSuffix(first, n);
    if (!taken.has(candidate)) return candidate;
  }
  throw slugTaken();
}

async function withSlug(owner: string, row: Row): Promise<Row> {
  if (row.slug !== null) return row;
  const slug = await freeSlug(owner, row.name ?? row.host ?? row.id);
  try {
    await getDb().update(agents).set({ slug }).where(and(eq(agents.id, row.id), eq(agents.owner, owner)));
  } catch (err) {
    if (isUniqueViolation(err)) return row;
    throw err;
  }
  return { ...row, slug };
}

const INSERT_TRIES = 3;

async function insertAgent<T extends typeof agents.$inferInsert & { slug: string }>(owner: string, first: T, base: string): Promise<T> {
  let next = first;
  for (let attempt = 1; attempt <= INSERT_TRIES; attempt += 1) {
    try {
      await getDb().transaction(async (tx) => {
        await tx.insert(agents).values(next);
        await ensureOwnCollection(tx, owner, next.id, Date.now());
      });
      return next;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      next = { ...next, slug: await freeSlug(owner, base) };
    }
  }
  throw new ServerListError('that organization already lists an agent with this address or slug', 409);
}

export interface AgentSummary {
  id: string;
  owner: string;
  kind: AgentKind;
  host: string | null;
  name: string | null;
  slug: string | null;
  addedAt: string;
  avatar: string | null;
  instanceId: string | null;
}

export async function listAllServers(): Promise<AgentSummary[]> {
  const rows = await getDb()
    .select({ id: agents.id, owner: agents.owner, kind: agents.kind, host: agents.host, name: agents.name, slug: agents.slug, addedAt: agents.addedAt, avatar: agents.avatar, instanceId: agents.instanceId })
    .from(agents)
    .orderBy(desc(agents.addedAt));
  return rows.map((r) => ({ ...r, kind: agentKindOf(r.kind), avatar: storedAvatar(r.avatar) }));
}

export async function listServersForOwner(subject: string): Promise<ServerEntry[]> {
  const owner = ownerOf(subject);
  const rows = await getDb().select(columns).from(agents).where(eq(agents.owner, owner)).orderBy(asc(agents.addedAt));
  const filled: Row[] = [];
  for (const row of rows) filled.push(await withSlug(owner, row));
  return filled.map(entryOf);
}

export async function addServerForOwner(subject: string, body: unknown): Promise<ServerEntry> {
  const owner = ownerOf(subject);
  const host = parseServerHost(isRecord(body) && typeof body.host === 'string' ? body.host : '');
  if (host === null) throw new ServerListError('host is not a server address', 400);
  const name = parseServerName(isRecord(body) ? body.name : undefined);
  const db = getDb();
  const held = await db.select(columns).from(agents).where(and(eq(agents.owner, owner), eq(agents.host, host)));
  const row = held[0];
  if (row !== undefined) {
    if (name === null) return entryOf(row);
    await db.update(agents).set({ name }).where(eq(agents.id, row.id));
    return entryOf({ ...row, name });
  }
  const next = { id: newId(), owner, kind: 'box', host, name, addedAt: new Date().toISOString(), instanceId: null, launchedAt: null, avatar: null, slug: await freeSlug(owner, name ?? host), awsConnection: null };
  return entryOf(await insertAgent(owner, next, name ?? host));
}

export async function addRemoteAgentForOwner(subject: string, body: unknown): Promise<ServerEntry> {
  const owner = ownerOf(subject);
  const name = parseServerName(isRecord(body) ? body.name : undefined);
  if (name === null) throw new ServerListError('give the agent a name', 400);
  const next = { id: newId(), owner, kind: 'remote', host: null, name, addedAt: new Date().toISOString(), instanceId: null, launchedAt: null, avatar: null, slug: await freeSlug(owner, name), awsConnection: null };
  return entryOf(await insertAgent(owner, next, name));
}

export interface LaunchRecord {
  id: string;
  host: string;
  name: string;
  instanceId: string;
  region: string;
}

export async function addLaunchedServer(subject: string, launch: LaunchRecord): Promise<ServerEntry> {
  const owner = ownerOf(subject);
  const host = parseServerHost(launch.host);
  if (host === null) throw new ServerListError('host is not a server address', 400);
  const next = {
    id: idOf(launch.id),
    owner,
    kind: 'box',
    host,
    name: parseServerName(launch.name),
    addedAt: new Date().toISOString(),
    instanceId: launch.instanceId,
    launchRegion: launch.region,
    launchedAt: new Date().toISOString(),
    avatar: null,
    slug: await freeSlug(owner, launch.name),
    awsConnection: null,
  };
  return entryOf(await insertAgent(owner, next, launch.name));
}

export interface ServerLaunch {
  instanceId: string;
  region: string;
  account: AwsAccount | null;
}

export async function instanceForOwner(subject: string, rawId: string): Promise<ServerLaunch | null> {
  const owner = ownerOf(subject);
  const id = idOf(rawId);
  const rows = await getDb()
    .select(placedColumns)
    .from(agents)
    .leftJoin(awsConnections, connectionJoin)
    .leftJoin(awsExternalIds, externalIdJoin)
    .where(and(eq(agents.id, id), eq(agents.owner, owner)));
  const row = rows[0];
  if (row === undefined) throw missing();
  return placementOf(row);
}

export interface DeletionRow {
  id: string;
  owner: string;
  host: string | null;
  name: string | null;
  addedAt: string;
  instanceId: string | null;
  region: string | null;
  account: AwsAccount | null;
}

async function deletionRow(id: string, owner: string | null): Promise<DeletionRow> {
  const byId = eq(agents.id, id);
  const rows = await getDb()
    .select({ id: agents.id, owner: agents.owner, host: agents.host, name: agents.name, addedAt: agents.addedAt, ...placedColumns })
    .from(agents)
    .leftJoin(awsConnections, connectionJoin)
    .leftJoin(awsExternalIds, externalIdJoin)
    .where(owner === null ? byId : and(byId, eq(agents.owner, owner)));
  const row = rows[0];
  if (row === undefined) throw missing();
  const placed = placementOf(row);
  return { id: row.id, owner: row.owner, host: row.host, name: row.name, addedAt: row.addedAt, instanceId: placed?.instanceId ?? null, region: placed?.region ?? null, account: placed?.account ?? null };
}

export async function deletionRowForOwner(subject: string, rawId: string): Promise<DeletionRow> {
  const owner = ownerOf(subject);
  return deletionRow(idOf(rawId), owner);
}

export async function deletionRowById(rawId: string): Promise<DeletionRow> {
  return deletionRow(idOf(rawId), null);
}

export async function launchForOwner(subject: string, rawId: string): Promise<ServerLaunch> {
  const launch = await instanceForOwner(subject, rawId);
  if (launch === null) throw new ServerListError('metro did not launch that server, so it has no boot log', 400);
  return launch;
}

function renameChanges(body: unknown): { name?: string | null; slug?: string } {
  const hasName = isRecord(body) && 'name' in body;
  const slug = isRecord(body) && typeof body.slug === 'string' ? parseSlug(body.slug) : undefined;
  if (!hasName && slug === undefined) throw new ServerListError('send a name or a slug', 400);
  return { ...(hasName ? { name: parseServerName(body.name) } : {}), ...(slug === undefined ? {} : { slug }) };
}

export async function renameServerForOwner(subject: string, rawId: string, body: unknown): Promise<ServerEntry> {
  const owner = ownerOf(subject);
  const id = idOf(rawId);
  const changes = renameChanges(body);
  try {
    const rows = await getDb()
      .update(agents)
      .set(changes)
      .where(and(eq(agents.id, id), eq(agents.owner, owner)))
      .returning(columns);
    const row = rows[0];
    if (row === undefined) throw missing();
    return entryOf(await withSlug(owner, row));
  } catch (err) {
    if (isUniqueViolation(err)) throw slugTaken();
    throw err;
  }
}

export async function setAvatarForOwner(subject: string, rawId: string, body: unknown): Promise<ServerEntry> {
  const owner = ownerOf(subject);
  const id = idOf(rawId);
  const avatar = parseAvatar(isRecord(body) ? body.avatar : undefined);
  const rows = await getDb()
    .update(agents)
    .set({ avatar })
    .where(and(eq(agents.id, id), eq(agents.owner, owner)))
    .returning(columns);
  const row = rows[0];
  if (row === undefined) throw missing();
  return entryOf(row);
}

function moveTarget(session: Session, body: unknown): { from: string; to: string } {
  const from = ownerOf(session.organization ?? '');
  if (session.role !== 'admin') throw new ServerListError('this needs the admin role in your organization', 403);
  const to = isRecord(body) && typeof body.organization === 'string' ? body.organization.trim() : '';
  if (!isOrganizationId(to)) throw new ServerListError('organization must be an organization id', 400);
  if (to === from) throw new ServerListError('the agent is already in that organization', 409);
  return { from, to };
}

async function assertAdminOf(directory: Pick<Directory, 'userOrganizations'>, session: Session, to: string): Promise<void> {
  const target = (await directory.userOrganizations(session.userId)).find((o) => o.id === to);
  if (target === undefined) throw new ServerListError('you are not a member of that organization', 404);
  if (target.role !== 'admin') throw new ServerListError('you need the admin role in that organization too', 403);
}

export type CarryMemory = (tx: Database, agent: string, from: string, to: string) => Promise<void>;

async function carryHistory(tx: Database, agent: string, from: string, to: string): Promise<void> {
  await tx.update(mcpCalls).set({ owner: to }).where(and(eq(mcpCalls.agent, agent), eq(mcpCalls.owner, from)));
  await tx.update(modelCalls).set({ owner: to }).where(and(eq(modelCalls.agent, agent), eq(modelCalls.owner, from)));
}

export async function moveAgentRows(tx: Database, id: string, from: string, to: string, carry: CarryMemory): Promise<Row[]> {
  const moved = await tx
    .update(agents)
    .set({
      owner: to,
      instanceId: sql`case when ${agents.awsConnection} is null then ${agents.instanceId} end`,
      launchRegion: sql`case when ${agents.awsConnection} is null then ${agents.launchRegion} end`,
      awsConnection: null,
      memoryRoutineAt: null,
    })
    .where(and(eq(agents.id, id), eq(agents.owner, from)))
    .returning(columns);
  if (moved.length > 0) {
    await leaveOrganization(tx, id);
    await carryAgentSessions(tx, id, to);
    await dropAgentChats(tx, id);
    await dropAgentRoutines(tx, id);
    await dropAgentSkills(tx, id);
    await carryHistory(tx, id, from, to);
    await carry(tx, id, from, to);
  }
  return moved;
}

async function changeOwner(id: string, from: string, to: string, carry: CarryMemory): Promise<ServerEntry> {
  try {
    const rows = await getDb().transaction((tx) => moveAgentRows(tx, id, from, to, carry));
    const row = rows[0];
    if (row === undefined) throw missing();
    return entryOf(row);
  } catch (err) {
    if (isUniqueViolation(err)) throw new ServerListError('that organization already lists an agent with this address or slug', 409);
    throw err;
  }
}

export async function moveServerForOwner(session: Session, rawId: string, body: unknown, directory: Pick<Directory, 'userOrganizations'>, carry: CarryMemory): Promise<ServerEntry> {
  const id = idOf(rawId);
  const { from, to } = moveTarget(session, body);
  await assertAdminOf(directory, session, to);
  return changeOwner(id, from, to, carry);
}

export async function deleteServerForOwner(session: Session, rawId: string): Promise<{ id: string; host: string | null }> {
  const owner = ownerOf(session.organization ?? '');
  const id = idOf(rawId);
  if (session.role === 'admin') return deleteServerRow(owner, id);
  const gone = await getDb()
    .delete(agents)
    .where(and(eq(agents.id, id), eq(agents.owner, owner), eq(agents.kind, 'box')))
    .returning({ id: agents.id, host: agents.host });
  if (gone[0] !== undefined) return gone[0];
  const held = await getDb().select({ id: agents.id }).from(agents).where(and(eq(agents.id, id), eq(agents.owner, owner)));
  if (held.length > 0) throw new ServerListError('deleting an agent without a server needs the admin role in your organization', 403);
  throw missing();
}

export async function deleteServerRow(owner: string, id: string): Promise<{ id: string; host: string | null }> {
  const gone = await getDb()
    .delete(agents)
    .where(and(eq(agents.id, id), eq(agents.owner, owner)))
    .returning({ id: agents.id, host: agents.host });
  const row = gone[0];
  if (row === undefined) throw missing();
  return row;
}
