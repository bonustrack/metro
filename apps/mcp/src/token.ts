import { and, eq } from 'drizzle-orm';
import { ApiError } from '@metro-labs/http/api-error';
import { MCP_TOKEN_RE } from '@metro-labs/http/mcp-server-protocol';
import { notEnrolled } from '@metro-labs/connectors/agent-auth';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import type { Database } from '@metro-labs/connectors/db/database';
import type { TokenScope } from '@metro-labs/connectors/db/agent-tokens';
import { findBearer, Touches, type Bearer } from '@metro-labs/connectors/db/bearers';
import { bearerWithConnectors, type AssignedConnector, type BearerConnectors } from '@metro-labs/connectors/db/connector-delivery';
import { isUniqueViolation } from '@metro-labs/connectors/db/errors';
import { touchMemberToken } from '@metro-labs/connectors/db/member-tokens';
import { agentKeys } from '@metro-labs/connectors/db/schema';
import { bearerWithSkills, type AgentSkill, type BearerSkills } from '@metro-labs/connectors/db/skills';
import type { McpIdentity } from './identity.js';

export interface Wanted {
  connectors: boolean;
  skills: boolean;
}

export interface Held {
  connectors?: readonly AssignedConnector[];
  skills?: readonly AgentSkill[];
}

export interface Caller {
  identity: McpIdentity;
  held: Held;
}

export interface TokenStore {
  callerOf: (tokenHash: string, wanted?: Wanted) => Promise<Caller | null>;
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

interface BearerRead {
  bearer: Bearer | null;
  held: Held;
}

const NOTHING: Wanted = { connectors: false, skills: false };

const heldOf = (connectors: BearerConnectors | null, skills: BearerSkills | null): Held => ({ ...(connectors === null ? {} : { connectors: connectors.assigned }), ...(skills === null ? {} : { skills: skills.skills }) });

const agreed = (bearers: readonly (Bearer | null)[]): Bearer | null => (bearers.includes(null) ? null : (bearers[0] ?? null));

async function bearerRead(db: Database, tokenHash: string, wanted: Wanted): Promise<BearerRead> {
  const [connectors, skills] = await Promise.all([wanted.connectors ? bearerWithConnectors(db, tokenHash) : null, wanted.skills ? bearerWithSkills(db, tokenHash) : null]);
  if (connectors === null && skills === null) return { bearer: await findBearer(db, tokenHash), held: {} };
  const bearers = [connectors, skills].flatMap((read) => (read === null ? [] : [read.bearer]));
  return { bearer: agreed(bearers), held: heldOf(connectors, skills) };
}

export function tokenStore(db: () => Database, now: () => number = Date.now): TokenStore {
  const touches = new Touches(db, now, 'mcp');
  const memberTouches = new Touches(db, now, 'mcp', touchMemberToken);
  return {
    callerOf: async (tokenHash, wanted = NOTHING) => {
      const { bearer, held } = await bearerRead(db(), tokenHash, wanted);
      if (bearer === null) return null;
      if (bearer.kind === 'box') return { identity: bearer.caller, held };
      if (!forMcp(bearer.caller.scopes)) return null;
      if (bearer.kind === 'key') {
        touches.note(bearer.caller.tokenId);
        return { identity: bearer.caller, held };
      }
      memberTouches.note(bearer.caller.tokenId);
      return { identity: bearer.caller, held: {} };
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
