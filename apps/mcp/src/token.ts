import { and, eq } from 'drizzle-orm';
import { ApiError } from '@metro-labs/http/api-error';
import { MCP_TOKEN_RE } from '@metro-labs/http/mcp-server-protocol';
import { notEnrolled } from '@metro-labs/connectors/agent-auth';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import type { Database } from '@metro-labs/connectors/db/database';
import type { TokenScope } from '@metro-labs/connectors/db/agent-tokens';
import { accessKeyLookup, boxByTokenHash, Touches } from '@metro-labs/connectors/db/bearers';
import { isUniqueViolation } from '@metro-labs/connectors/db/errors';
import { findMemberToken, touchMemberToken, type MemberIdentity } from '@metro-labs/connectors/db/member-tokens';
import { agentKeys } from '@metro-labs/connectors/db/schema';
import type { McpIdentity } from './identity.js';

export interface TokenStore {
  callerOf: (tokenHash: string) => Promise<McpIdentity | null>;
  setHash: (identity: AgentKeyRow, tokenHash: string) => Promise<void>;
}

const BEARER = 'Bearer ';
const MCP_SCOPES: ReadonlySet<TokenScope> = new Set(['connectors', 'memory']);

export function bearerToken(header: string | undefined): string | null {
  if (header === undefined || !header.startsWith(BEARER)) return null;
  const token = header.slice(BEARER.length).trim();
  return MCP_TOKEN_RE.test(token) ? token : null;
}

const forMcp = (scopes: readonly TokenScope[]): boolean => scopes.some((scope) => MCP_SCOPES.has(scope));

function memberLookup(db: () => Database, now: () => number): (tokenHash: string) => Promise<MemberIdentity | null> {
  const touches = new Touches(db, now, 'mcp', touchMemberToken);
  return async (tokenHash) => {
    const member = await findMemberToken(db(), tokenHash);
    if (member === null || !forMcp(member.scopes)) return null;
    touches.note(member.tokenId);
    return member;
  };
}

export function tokenStore(db: () => Database, now: () => number = Date.now): TokenStore {
  const touches = new Touches(db, now, 'mcp');
  const accessKeyOf = accessKeyLookup(db);
  const memberOf = memberLookup(db, now);
  return {
    callerOf: async (tokenHash) => {
      const box = await boxByTokenHash(db(), tokenHash);
      if (box !== null) return box;
      const remote = await accessKeyOf(tokenHash);
      if (remote === null) return memberOf(tokenHash);
      if (!forMcp(remote.scopes)) return null;
      touches.note(remote.tokenId);
      return remote;
    },
    setHash: async (identity, tokenHash) => {
      try {
        const saved = await db()
          .update(agentKeys)
          .set({ mcpTokenHash: tokenHash })
          .where(and(eq(agentKeys.agent, identity.agent), eq(agentKeys.owner, identity.owner), eq(agentKeys.keyId, identity.keyId)))
          .returning({ agent: agentKeys.agent });
        if (saved.length === 0) throw notEnrolled();
      } catch (err) {
        if (isUniqueViolation(err)) throw new ApiError('This MCP token is already in use. Make a new one.', 409);
        throw err;
      }
    },
  };
}
