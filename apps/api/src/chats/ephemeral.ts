import { createHmac, timingSafeEqual } from 'node:crypto';
import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { EPHEMERAL_TICKET_S, signChatTicket } from '@metro-labs/http/chat-ticket';
import { boxAgent, callerSender, isAdmin, keysOf, type Caller, type ChatsDeps } from './read.js';

export interface EphemeralTicketView {
  renewal: string;
  chat: string;
  ticket: string;
  expiresAt: number;
}

function chatIdOf(body: unknown): string {
  if (!isRecord(body) || body.chat === undefined || body.chat === null) return newId();
  const chat = parseId(body.chat);
  if (chat === null) throw new ApiError('chat must be a valid chat id', 400);
  return chat;
}

export async function ephemeralTicket(deps: ChatsDeps, caller: Caller, body: unknown): Promise<EphemeralTicketView> {
  if (caller.guest === true) throw new ApiError('Guests cannot start a private chat.', 403);
  const keys = keysOf(deps);
  const agent = await boxAgent(deps, caller.owner, body);
  const chat = chatIdOf(body);
  const renewal = createHmac('sha256', keys.seal)
    .update(JSON.stringify(['private-chat', caller.owner, caller.session.userId, agent, chat]))
    .digest('base64url');
  if (isRecord(body) && body.chat != null) {
    const proof = Buffer.from(typeof body.renewal === 'string' ? body.renewal : '');
    if (proof.length !== renewal.length || !timingSafeEqual(proof, Buffer.from(renewal))) {
      throw new ApiError('Private chat renewal refused.', 403);
    }
  }
  const sender = await callerSender(deps, caller);
  const now = deps.now();
  const ticket = signChatTicket(
    keys.signer,
    {
      organization: caller.owner,
      agent,
      chat,
      user: caller.session.userId,
      name: sender.name,
      email: sender.email,
      admin: isAdmin(caller),
      act: 'ephemeral',
      message: null,
      digest: null,
      files: [],
      group: false,
    },
    now,
  );
  return { chat, ticket, renewal, expiresAt: Math.floor(now / 1000) * 1000 + EPHEMERAL_TICKET_S * 1000 };
}
