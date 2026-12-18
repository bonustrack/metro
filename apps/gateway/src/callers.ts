import type { IncomingMessage } from 'node:http';
import { headerText } from '@metro-labs/http/api-http';
import { MCP_TOKEN_RE } from '@metro-labs/http/mcp-server-protocol';
import { tokenHashOf } from '@metro-labs/connectors/db/agent-tokens';
import { findBearer, Touches } from '@metro-labs/connectors/db/bearers';
import type { Database } from '@metro-labs/connectors/db/database';
import { gatewayAllowed } from '@metro-labs/connectors/db/member-access';
import { touchMemberToken } from '@metro-labs/connectors/db/member-tokens';

export interface Caller {
  agent: string | null;
  user: string | null;
  owner: string;
  origin: 'box' | 'key';
  token: string | null;
}

export type CallerOf = (token: string) => Promise<Caller | null>;

const BEARER = 'Bearer ';
const CREDENTIAL_HEADERS = ['x-api-key', 'authorization', 'x-metro-key'];

export function keyOf(req: IncomingMessage): string | null {
  const api = headerText(req, 'x-api-key');
  const auth = headerText(req, 'authorization');
  const token = api !== '' ? api : auth.startsWith(BEARER) ? auth.slice(BEARER.length).trim() : '';
  return MCP_TOKEN_RE.test(token) ? token : null;
}

export function dropCredentials(req: IncomingMessage): void {
  for (const name of CREDENTIAL_HEADERS) Reflect.deleteProperty(req.headers, name);
}

export const callerScope = (caller: Caller): string => `${caller.owner}\n${caller.agent ?? `person ${caller.user ?? ''}`}`;

export function callerLookup(db: () => Database, now: () => number = Date.now): CallerOf {
  const touches = new Touches(db, now, 'gateway');
  const memberTouches = new Touches(db, now, 'gateway', touchMemberToken);
  return async (token) => {
    const bearer = await findBearer(db(), tokenHashOf(token));
    if (bearer === null) return null;
    if (bearer.kind === 'box') return { agent: bearer.caller.agent, user: null, owner: bearer.caller.owner, origin: 'box', token: null };
    const { scopes, tokenId, owner } = bearer.caller;
    if (!scopes.includes('gateway')) return null;
    if (bearer.kind === 'key') {
      touches.note(tokenId);
      return { agent: bearer.caller.agent, user: null, owner, origin: 'key', token: tokenId };
    }
    if (!(await gatewayAllowed(db(), bearer.caller))) return null;
    memberTouches.note(tokenId);
    return { agent: null, user: bearer.caller.user, owner, origin: 'key', token: tokenId };
  };
}
