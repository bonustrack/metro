import { chatAskersOf } from '@metro-labs/http/mcp-server-protocol';
import { isTokenIdentity } from '@metro-labs/connectors/db/agent-tokens';
import type { AskerAccess } from '@metro-labs/connectors/db/asker-access';
import { isMemberIdentity } from '@metro-labs/connectors/db/member-tokens';
import type { McpDeps } from './deps.js';
import type { McpIdentity } from './identity.js';

export interface ChatTurn {
  askers: string[] | null;
  access: AskerAccess | null;
}

const NO_TURN: ChatTurn = { askers: null, access: null };

const NOTHING_USABLE: AskerAccess = { connectors: new Map(), skills: new Set(), stores: new Map() };

export type Who = 'agent' | 'person' | 'chat';

export async function chatTurnOf(deps: Pick<McpDeps, 'people'>, identity: McpIdentity, params: Record<string, unknown>): Promise<ChatTurn> {
  if (isMemberIdentity(identity) || isTokenIdentity(identity)) return NO_TURN;
  const askers = chatAskersOf(params);
  if (askers === null) return NO_TURN;
  if (askers.length === 0) return { askers, access: NOTHING_USABLE };
  return { askers, access: await deps.people.askers(identity.owner, askers) };
}

export const whoOf = (identity: McpIdentity, turn: ChatTurn): Who => (isMemberIdentity(identity) ? 'person' : turn.access === null ? 'agent' : 'chat');
