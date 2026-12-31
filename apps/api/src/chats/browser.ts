import { createPublicKey } from 'node:crypto';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import { membershipOf } from '@metro-labs/connectors/db/member-tokens';
import { verifyChatTicket } from '@metro-labs/http/chat-ticket';
import type { ChatRow } from '../db/chats.js';
import { reachIn } from '../db/chat-seats.js';
import { agentChat, type AgentChatsDeps } from './agent-chat.js';
import { memberAccess, guestAccess } from './model.js';
import { keysOf } from './read.js';

export async function browserAccess(deps: AgentChatsDeps, identity: AgentKeyRow, body: unknown): Promise<{ allowed: boolean }> {
  const db = deps.db();
  const { chat, input } = await agentChat(db, identity, body);
  if (input.ticket === undefined) {
    const by = input.by;
    if (typeof by !== 'string' || !by || !(await membershipOf(db, chat.owner, by))) return { allowed: false };
    return { allowed: memberAccess(chat, by, await reachIn(db, chat, by)) === 'write' };
  }
  return watch(deps, chat, identity.agent, input.ticket);
}

async function watch(deps: AgentChatsDeps, chat: ChatRow, agent: string, token: unknown): Promise<{ allowed: boolean }> {
  const db = deps.db();
  const { signer } = keysOf(deps);
  const ticket = await verifyChatTicket(token, { keyFor: (kid) => Promise.resolve(kid === signer.kid ? createPublicKey(signer.privateKey) : null) }, deps.now());
  if (!ticket || ticket.chat !== chat.id || ticket.agent !== agent || ticket.organization !== chat.owner) return { allowed: false };
  if (ticket.expiresAt <= deps.now() || (ticket.act !== 'view' && ticket.act !== 'watch')) return { allowed: false };
  const reach = await reachIn(db, chat, ticket.user);
  if (ticket.guest) return { allowed: guestAccess(ticket.user, reach.seats) !== null };
  return { allowed: await membershipOf(db, chat.owner, ticket.user) !== null && memberAccess(chat, ticket.user, reach) !== null };
}
