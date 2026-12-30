import { sql } from 'drizzle-orm';
import { ensureOwnCollection } from '@metro-labs/connectors/db/memory-stores';
import type { Database } from '../src/db/client.ts';
import * as s from '../src/db/schema.ts';

export const GONE = 'GONE';
export const ORG_GONE = 'org_01KGONE00000000000000000';
export const ORG_KEPT = 'org_01KKEPT00000000000000000';
export const OPERATOR = 'user_01KOPERATOR000000000000000';
export const SHARED = 'user_01KSHARED00000000000000000';
export const ONLY_GONE = 'user_01KONLYOLD0000000000000000';
export const ONLY_KEPT = 'user_01KONLYNEW0000000000000000';
export const MOVED_AGENT = 'tonyagent01';
export const KEPT_AGENT = 'beaagent001';

const AT = 1_790_000_000_000;
const CHALLENGE = 'c'.repeat(43);
const ISO = '2026-10-01T00:00:00.000Z';

interface Owner {
  org: string;
  tag: string;
  agent: string;
}

async function people(db: Database): Promise<void> {
  await db.insert(s.users).values([
    { id: OPERATOR, email: 'operator@example.com', name: 'Operator', updatedAt: ISO, lastOrganization: ORG_KEPT },
    { id: SHARED, email: 'shared@example.com', name: 'Sam Shared', updatedAt: ISO, lastOrganization: ORG_KEPT },
    { id: ONLY_GONE, email: 'leaving@example.com', name: 'Lea Leaving', updatedAt: ISO, lastOrganization: ORG_GONE },
    { id: ONLY_KEPT, email: 'staying@example.com', name: 'Stan Staying', updatedAt: ISO, lastOrganization: ORG_KEPT },
  ]);
  await db.insert(s.organizations).values([
    { id: ORG_GONE, slug: 'snapshot-labs', name: 'Snapshot Labs', createdAt: ISO, updatedAt: ISO },
    { id: ORG_KEPT, slug: 'stage-labs', name: 'Stage Labs', createdAt: ISO, updatedAt: ISO },
  ]);
  const member = (id: string, organization: string, userId: string, role: 'admin' | 'member'): typeof s.memberships.$inferInsert => ({ id, organization, userId, role, createdAt: AT, updatedAt: AT });
  await db.insert(s.memberships).values([
    member('om_01KMEMBER00000000000000001', ORG_GONE, SHARED, 'admin'),
    member('om_01KMEMBER00000000000000002', ORG_GONE, ONLY_GONE, 'member'),
    member('om_01KMEMBER00000000000000003', ORG_KEPT, OPERATOR, 'admin'),
    member('om_01KMEMBER00000000000000004', ORG_KEPT, SHARED, 'member'),
    member('om_01KMEMBER00000000000000005', ORG_KEPT, ONLY_KEPT, 'member'),
  ]);
  await db.insert(s.agents).values([
    { id: MOVED_AGENT, owner: ORG_KEPT, host: 'tony.tail0000.ts.net', name: 'Tony', addedAt: ISO, slug: 'tony' },
    { id: KEPT_AGENT, owner: ORG_KEPT, host: 'bea.tail0000.ts.net', name: 'Bea', addedAt: ISO, slug: 'bea' },
  ]);
  for (const agent of [MOVED_AGENT, KEPT_AGENT]) await ensureOwnCollection(db, ORG_KEPT, agent, AT);
}

async function connectorRows(db: Database, { org, tag, agent }: Owner): Promise<void> {
  const connector = `conn${tag}01`;
  const approval = tag === GONE ? 'gonea' : 'kepta';
  await db.insert(s.connectors).values({ id: connector, owner: org, name: `Notion ${tag}`, url: 'https://mcp.example.com', auth: 'oauth', secret: 'v1.sealed', createdBy: SHARED, createdAt: ISO, updatedAt: ISO });
  await db.insert(s.connectorTools).values({ connector, tools: '[]', listedAt: AT });
  await db.insert(s.connectorAgents).values({ connector, agent, createdBy: SHARED, createdAt: ISO });
  await db.insert(s.connectorSubscriptions).values({ id: `sub${tag}01`, owner: org, connector, agent, event: 'mail', secret: 'v1.sealed', signedIn: 'x' });
  await db.insert(s.connectorEvents).values({ id: `evt${tag}01`, owner: org, connector, agent, subscription: `sub${tag}01`, event: 'mail', eventId: `e${tag}`, body: 'v1.sealed', receivedAt: AT });
  await db.insert(s.mcpApprovals).values({ id: approval, owner: org, agent, connector, tool: 'search', argsDigest: 'd', preview: '{}', state: 'pending', requestedAt: AT });
  await db.insert(s.mcpCalls).values({ id: `call${tag}001`, owner: org, agent, connectorKey: 'notion', tool: 'search', outcome: 'ok', ms: 10, at: AT });
  await db.insert(s.pushOutbox).values({ id: `push${tag}01`, owner: org, agent, approval, title: 'Approval', body: 'search', url: 'https://metro.box/', createdAt: AT, nextAt: AT });
}

async function agentRows(db: Database, { org, tag, agent }: Owner): Promise<void> {
  await db.insert(s.agentKeys).values({ agent, owner: org, keyId: `key${tag}`, signingKey: `sign${tag}`, enrolledBy: SHARED, enrolledAt: ISO, mcpTokenHash: `hash${tag}` });
  await db.insert(s.agentTokens).values({ id: `tok${tag}01`, owner: org, agent, label: 'Laptop', tokenHash: `${tag}${'t'.repeat(39)}`, createdBy: SHARED, createdAt: AT });
  await db.insert(s.agentNonces).values({ keyId: `key${tag}`, nonce: `n${tag}`, owner: org, expiresAt: AT });
  await db.insert(s.oauthGrants).values({ id: `grant${tag}`, clientId: 'c', clientName: 'Claude', redirectUri: 'https://claude.ai/cb', codeChallenge: CHALLENGE, createdAt: AT, expiresAt: AT, owner: org, agent, createdBy: SHARED, codeHash: `code${tag}` });
}

async function modelRows(db: Database, { org, tag, agent }: Owner): Promise<void> {
  const connection = `mconn${tag}1`;
  await db.insert(s.modelConnections).values({ id: connection, owner: org, provider: 'anthropic', label: 'Claude', secret: 'v1.sealed', createdBy: SHARED, createdAt: ISO, updatedAt: ISO });
  await db.insert(s.modelRoutes).values([
    { id: `route${tag}1`, owner: org, agent: null, route: '{}', updatedBy: SHARED, updatedAt: ISO },
    { id: `route${tag}2`, owner: org, agent, route: '{}', updatedBy: SHARED, updatedAt: ISO },
  ]);
  await db.insert(s.modelHosts).values({ owner: org, chatgptHostId: `urn:uuid:${tag === GONE ? '1' : '2'}${'0'.repeat(35)}` });
  await db.insert(s.modelCalls).values({
    id: `mcall${tag}01`, owner: org, agent, origin: 'box', lane: 'main', kind: 'message', model: 'claude', attempt: 1, outcome: 'ok', status: 200,
    inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, ms: 5, at: AT,
  });
  await db.insert(s.modelWindows).values({ owner: org, connection, label: 'five hours', at: AT });
}

async function contentRows(db: Database, { org, tag, agent }: Owner): Promise<void> {
  const chat = `chat${tag}01`;
  await db.insert(s.chats).values({ id: chat, owner: org, agent, createdBy: SHARED, title: 'v1.sealed', createdAt: AT, updatedAt: AT });
  await db.insert(s.chatMembers).values({ chat, userId: SHARED, addedBy: SHARED, addedAt: AT });
  await db.insert(s.chatPins).values({ chat, userId: SHARED, pinnedAt: AT });
  await db.insert(s.chatMessages).values({ id: `msg${tag}01`, chat, seq: 1, role: 'user', author: SHARED, body: 'v1.sealed', at: AT });
  await db.insert(s.chatReads).values({ chat, userId: SHARED, seenSeq: 1 });
  await db.insert(s.chatReports).values({ id: `rep${tag}01`, owner: org, chat, message: `msg${tag}01`, reason: 'other', body: 'v1.sealed', at: AT });
  await db.insert(s.chatTags).values({ id: `tag${tag}01`, owner: org, kind: 'label', name: 'bug', createdBy: SHARED, createdAt: AT });
  await db.insert(s.chatLabels).values({ chat, tag: `tag${tag}01`, addedAt: AT });
  await db.insert(s.chatViews).values({ owner: org, userId: SHARED, groupBy: 'status', updatedAt: AT });
  await db.insert(s.routines).values({ id: `rtn${tag}01`, owner: org, agent, createdBy: SHARED, title: 'v1.sealed', prompt: 'v1.sealed', rule: '{}', createdAt: AT, updatedAt: AT });
  await db.insert(s.routineRuns).values({ chat, routine: `rtn${tag}01`, at: AT, state: 'done' });
  const session = `sess${tag}01`;
  await db.insert(s.agentSessions).values({ id: session, owner: org, agent, session: `s-${tag}`, kind: 'chat', chat, path: `s-${tag}.jsonl`, size: 1, createdAt: AT, updatedAt: AT });
  await db.insert(s.sessionChunks).values({ session, seq: 0, start: 0, bytes: 1, sha256: `sha${tag}`, body: 'v1.sealed', at: AT });
  await db.insert(s.agentLedgers).values({ agent, owner: org, ledger: 'v1.sealed', updatedAt: AT });
  const source = `src${tag}01`;
  const skill = `skill${tag}1`;
  await db.insert(s.skillSources).values({ id: source, owner: org, repository: 'example/skills', ref: 'main', folder: 'skills', token: 'v1.sealed', createdBy: SHARED, createdAt: AT });
  await db.insert(s.skills).values({ id: skill, owner: org, name: `report-${tag.toLowerCase()}`, description: 'd', origin: 'page', revision: 1, createdBy: SHARED, createdAt: AT, updatedAt: AT });
  await db.insert(s.skillRevisions).values({ skill, revision: 1, size: 1, createdAt: AT });
  await db.insert(s.skillFiles).values({ skill, revision: 1, path: 'SKILL.md', sha256: `sha${tag}`, size: 1 });
  await db.insert(s.skillBlobs).values({ owner: org, sha256: `sha${tag}`, body: 'v1.sealed', size: 1, createdAt: AT });
  await db.insert(s.skillAgents).values({ skill, agent, createdBy: SHARED, createdAt: AT });
  await db.insert(s.skillUses).values({ id: `use${tag}0001`, owner: org, agent, skill, skillName: `report-${tag.toLowerCase()}`, revision: 1, origin: 'box', by: 'model', at: AT });
  await db.insert(s.memberTokens).values({ id: `mtok${tag}`.padEnd(11, '0').slice(0, 11), owner: org, membership: tag === GONE ? 'om_01KMEMBER00000000000000001' : 'om_01KMEMBER00000000000000004', label: 'Laptop', tokenHash: `mtokhash${tag}`, createdAt: AT });
  const note = `note${tag}01`;
  await db.insert(s.memoryNotes).values({ id: note, owner: org, store: agent, pathHash: `path${tag}`, path: 'v1.sealed', revision: 1, size: 1, seq: 1, updatedAt: AT, updatedKind: 'agent' });
  await db.insert(s.memoryRevisions).values({ note, revision: 1, content: 'v1.sealed', sha256: `sha${tag}`, size: 1, createdAt: AT, kind: 'agent' });
  await db.insert(s.memoryImports).values({ agent, owner: org, answer: '{}', imported: 1, refused: 0, createdAt: AT });
  await db.insert(s.memoryReads).values({ owner: org, agent, note, day: '2026-09-21', reads: 3, lastAt: AT });
  const store = `store${tag}01`;
  await db.insert(s.memoryStores).values({ id: store, owner: org, name: 'Handbook', slug: `handbook-${tag.toLowerCase()}`, createdAt: AT, createdBy: SHARED });
  await db.insert(s.memoryStoreAgents).values({ store, agent, createdAt: AT, createdBy: SHARED });
  await db.insert(s.memoryNotes).values({ id: `snote${tag}1`, owner: org, store, pathHash: `spath${tag}`, path: 'v1.sealed', revision: 1, size: 1, seq: 2, updatedAt: AT, updatedKind: 'agent' });
  const role = `role_${tag === GONE ? '0000000000000000000000000G' : '0000000000000000000000000K'}`;
  await db.insert(s.roles).values({ id: role, owner: org, name: 'Sales', createdBy: SHARED, createdAt: AT, updatedAt: AT });
  await db.insert(s.itemGrants).values({ id: `grant${tag}`.padEnd(11, '0').slice(0, 11), owner: org, store, role, policy: '{}', createdBy: SHARED, createdAt: AT });
  await db.insert(s.itemBlocks).values({ id: `block${tag}`.padEnd(11, '0').slice(0, 11), owner: org, store, member: tag === GONE ? 'om_01KMEMBER00000000000000002' : 'om_01KMEMBER00000000000000004', createdBy: SHARED, createdAt: AT });
}

export async function seedOrganizations(db: Database): Promise<void> {
  await people(db);
  for (const owner of [{ org: ORG_GONE, tag: GONE, agent: MOVED_AGENT }, { org: ORG_KEPT, tag: 'KEPT', agent: KEPT_AGENT }]) {
    await connectorRows(db, owner);
    await agentRows(db, owner);
    await modelRows(db, owner);
    await contentRows(db, owner);
  }
  await db.insert(s.oauthGrants).values({ id: 'grantwaits1', clientId: 'c', clientName: 'Cursor', redirectUri: 'https://cursor.com/cb', codeChallenge: CHALLENGE, createdAt: AT, expiresAt: AT });
}

const rowsOf = <T>(answer: unknown): T[] => (Array.isArray(answer) ? (answer as T[]) : ((answer as { rows: T[] }).rows));

export async function publicTables(db: Database): Promise<string[]> {
  const answer = await db.execute(sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`);
  return rowsOf<{ table_name: string }>(answer).map((r) => r.table_name);
}

export async function organizationColumns(db: Database): Promise<{ table: string; column: string }[]> {
  const answer = await db.execute(sql`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND (column_name = 'owner' OR column_name LIKE '%organization%') ORDER BY table_name, column_name`);
  return rowsOf<{ table_name: string; column_name: string }>(answer).map((r) => ({ table: r.table_name, column: r.column_name }));
}

export async function everyRow(db: Database): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const table of await publicTables(db)) {
    const answer = await db.execute(sql.raw(`SELECT row_to_json(t)::text AS row FROM "${table}" t`));
    out.set(table, rowsOf<{ row: string }>(answer).map((r) => r.row).sort());
  }
  return out;
}
