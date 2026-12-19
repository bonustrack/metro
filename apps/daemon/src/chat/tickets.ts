import type { IncomingMessage } from 'node:http';
import type { ChatFile } from '@metro-labs/core/chat';
import { ApiError } from '@metro-labs/http/api-error';
import { apiSession } from '@metro-labs/http/api-http';
import { textDigest, verifyChatTicket, type ChatTicket } from '@metro-labs/http/chat-ticket';
import type { KeySource } from '@metro-labs/http/user-token';

export interface TicketFacts {
  keys: KeySource;
  owner: () => string | null;
  server: () => string | null;
  now: () => number;
  outsider?: (req: IncomingMessage) => Promise<string | null>;
}

export interface ChatCaller {
  userId: string;
  outside?: ApiError;
}

const refused = (why: string): ApiError => new ApiError(why, 403);

const READ_ONLY = 'You can read this chat, not write in it.';

async function memberOf(req: IncomingMessage): Promise<ChatCaller> {
  const userId = (await apiSession(req))?.userId;
  if (userId === undefined) throw new ApiError('unauthorized', 401);
  return { userId };
}

export class ChatGate {
  private readonly spent = new Map<string, number>();

  constructor(private readonly facts: TicketFacts) {}

  async caller(req: IncomingMessage): Promise<ChatCaller> {
    try {
      return await memberOf(req);
    } catch (err) {
      const userId = err instanceof ApiError && err.status === 403 ? await this.facts.outsider?.(req) : null;
      if (!(err instanceof ApiError) || typeof userId !== 'string') throw err;
      return { userId, outside: err };
    }
  }

  async check(token: unknown, caller: ChatCaller): Promise<ChatTicket> {
    const ticket = await this.read(token, caller);
    if (ticket.act === 'watch') throw refused(READ_ONLY);
    return ticket;
  }

  async read(token: unknown, caller: ChatCaller): Promise<ChatTicket> {
    const now = this.facts.now();
    const ticket = await verifyChatTicket(token, this.facts.keys, now);
    if (ticket === null) throw refused('This chat needs a fresh ticket from metro.box. Reload the chat.');
    if (ticket.organization !== this.facts.owner()) throw refused('This chat belongs to another organization.');
    if (ticket.agent !== this.facts.server()) throw refused('This chat is for another agent.');
    if (ticket.user !== caller.userId) throw refused('This chat ticket was made for someone else.');
    if (caller.outside !== undefined && !ticket.guest) throw caller.outside;
    return ticket;
  }

  async send(token: unknown, caller: ChatCaller, text: string): Promise<ChatTicket & { message: string }> {
    const ticket = await this.check(token, caller);
    const message = ticket.message;
    if (ticket.act !== 'send' || message === null || ticket.digest !== textDigest(text)) throw refused('This ticket does not send this message.');
    return { ...ticket, message };
  }

  async fileOf(token: unknown, caller: ChatCaller, message: string, id: string): Promise<{ ticket: ChatTicket; file: ChatFile }> {
    const ticket = await this.check(token, caller);
    const file = ticket.act === 'send' && ticket.message === message ? ticket.files.find((f) => f.id === id) : undefined;
    if (file === undefined) throw new ApiError('No such file.', 404);
    return { ticket, file };
  }

  spend<T>(ticket: ChatTicket, use: () => T): T {
    this.sweep();
    if (this.spent.has(ticket.id)) throw refused('This message was already sent to the agent.');
    const used = use();
    this.spent.set(ticket.id, ticket.expiresAt);
    return used;
  }

  private sweep(): void {
    const now = this.facts.now();
    for (const [id, until] of this.spent) if (until + 60_000 < now) this.spent.delete(id);
  }
}
