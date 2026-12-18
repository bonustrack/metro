import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { errMsg, log } from '@metro-labs/core/log';
import { agentKeyColumns, type AgentKeyRow } from './agent-keys.js';
import { agentTokenIdentity, findAgentToken, liveAgentToken, touchAgentToken, type AgentTokenFields, type AgentTokenIdentity } from './agent-tokens.js';
import type { Database } from './database.js';
import { liveMemberToken, memberIdentityOf, type MemberIdentity, type MemberTokenFields } from './member-tokens.js';
import { agentKeys, agents } from './schema.js';

export const TOUCH_EVERY_MS = 60_000;
const TOUCHED_MAX = 10_000;

export class Touches {
  private readonly last = new Map<string, number>();
  private quiet = false;

  constructor(
    private readonly db: () => Database,
    private readonly now: () => number,
    private readonly app: string,
    private readonly touch: (db: Database, id: string, now: number) => Promise<void> = touchAgentToken,
  ) {}

  note(id: string): void {
    const now = this.now();
    const seen = this.last.get(id);
    if (seen !== undefined && now - seen < TOUCH_EVERY_MS) return;
    if (this.last.size >= TOUCHED_MAX) this.forgetOld(now);
    this.last.set(id, now);
    this.touch(this.db(), id, now).then(() => {
      this.quiet = false;
    }, (err: unknown) => {
      if (this.quiet) return;
      this.quiet = true;
      log.warn({ err: errMsg(err) }, `${this.app}: could not note when an access key was last used, later failures stay quiet until one works`);
    });
  }

  private forgetOld(now: number): void {
    for (const [id, at] of this.last) if (now - at >= TOUCH_EVERY_MS) this.last.delete(id);
    if (this.last.size >= TOUCHED_MAX) this.last.clear();
  }
}

const boxToken = (db: Database, tokenHash: string) =>
  db
    .select(agentKeyColumns)
    .from(agentKeys)
    .innerJoin(agents, and(eq(agents.id, agentKeys.agent), eq(agents.owner, agentKeys.owner), isNotNull(agents.host)))
    .where(eq(agentKeys.mcpTokenHash, tokenHash))
    .limit(1);

export async function boxByTokenHash(db: Database, tokenHash: string): Promise<AgentKeyRow | null> {
  return (await boxToken(db, tokenHash))[0] ?? null;
}

export const accessKeyLookup = (db: () => Database): ((tokenHash: string) => Promise<AgentTokenIdentity | null>) => (tokenHash) => findAgentToken(db(), tokenHash);

export type Bearer = { kind: 'box'; caller: AgentKeyRow } | { kind: 'key'; caller: AgentTokenIdentity } | { kind: 'member'; caller: MemberIdentity };

export interface BearerFields {
  box: AgentKeyRow | null;
  key: AgentTokenFields | null;
  member: MemberTokenFields | null;
}

export const BEARER_ROW = sql`(values (1)) as bearer(one)`;

export const JOINED = sql`true`;

export function bearerSources(db: Database, tokenHash: string) {
  const box = boxToken(db, tokenHash).as('box');
  const key = liveAgentToken(db, tokenHash).as('key');
  const member = liveMemberToken(db, tokenHash).as('member');
  return {
    box,
    key,
    member,
    fields: {
      box: { agent: box.agent, owner: box.owner, keyId: box.keyId, signingKey: box.signingKey, enrolledBy: box.enrolledBy, enrolledAt: box.enrolledAt },
      key: { agent: key.agent, owner: key.owner, tokenId: key.tokenId, kind: key.kind, scopes: key.scopes },
      member: { owner: member.owner, membership: member.membership, tokenId: member.tokenId, scopes: member.scopes, user: member.user, role: member.role },
    },
    agent: sql<string | null>`coalesce(${box.agent}, ${key.agent})`,
    owner: sql<string | null>`coalesce(${box.owner}, ${key.owner})`,
  };
}

export function bearerOf(row: BearerFields): Bearer | null {
  if (row.box !== null) return { kind: 'box', caller: row.box };
  if (row.key !== null) return { kind: 'key', caller: agentTokenIdentity(row.key) };
  return row.member === null ? null : { kind: 'member', caller: memberIdentityOf(row.member) };
}

export async function findBearer(db: Database, tokenHash: string): Promise<Bearer | null> {
  const on = bearerSources(db, tokenHash);
  const rows = await db.select(on.fields).from(BEARER_ROW).leftJoin(on.box, JOINED).leftJoin(on.key, JOINED).leftJoin(on.member, JOINED);
  return rows[0] === undefined ? null : bearerOf(rows[0]);
}
