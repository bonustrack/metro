import type { IncomingMessage } from 'node:http';
import { chatFilesOf, type ChatFile } from '@metro-labs/core/chat';
import { parseId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import { apiSession } from '@metro-labs/http/api-http';
import { isMessageAct, textDigest, verifyChatTicket, type ChatTicket } from '@metro-labs/http/chat-ticket';
import type { KeySource } from '@metro-labs/http/user-token';

export interface TicketFacts {
  keys: KeySource;
  owner: () => string | null;
  server: () => string | null;
  now: () => number;
  rooms?: Set<string>;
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

  private async signed(token: unknown): Promise<ChatTicket> {
    const ticket = await verifyChatTicket(token, this.facts.keys, this.facts.now());
    if (ticket === null) throw refused('This chat needs a fresh ticket from metro.box. Reload the chat.');
    return this.here(ticket);
  }

  private here(ticket: ChatTicket): ChatTicket {
    if (ticket.organization !== this.facts.owner()) throw refused('This chat belongs to another organization.');
    if (ticket.agent !== this.facts.server()) throw refused('This chat is for another agent.');
    return ticket;
  }

  async lends(token: unknown, chat: string, id: string): Promise<boolean> {
    const ticket = await verifyChatTicket(token, this.facts.keys, this.facts.now());
    if (ticket?.act !== 'file') return false;
    if (this.here(ticket).chat !== chat || ticket.files[0]?.id !== id) throw refused('This ticket is not for this file.');
    return true;
  }

  async read(token: unknown, caller: ChatCaller): Promise<ChatTicket> {
    const ticket = await this.signed(token);
    if (ticket.act === 'file') throw refused('This ticket is for the server of another agent.');
    if (ticket.user !== caller.userId) throw refused('This chat ticket was made for someone else.');
    if (caller.outside !== undefined && !ticket.guest) throw caller.outside;
    return ticket;
  }

  async closing(token: unknown): Promise<ChatTicket> {
    const ticket = await this.signed(token);
    if (ticket.act !== 'ephemeral' || ticket.guest) throw refused('This ticket is not for a private chat.');
    return ticket;
  }

  async send(token: unknown, caller: ChatCaller, text: string, rawMessage?: unknown, rawFiles?: unknown): Promise<ChatTicket & { message: string }> {
    const ticket = await this.check(token, caller);
    if (ticket.act === 'ephemeral') {
      const message = parseId(rawMessage);
      const files = rawFiles === undefined ? [] : chatFilesOf(rawFiles);
      if (message === null || files === null) throw new ApiError('message id and valid files are required', 400);
      return { ...ticket, message, files };
    }
    const message = ticket.message;
    if (!isMessageAct(ticket.act) || message === null || ticket.digest !== textDigest(text)) throw refused('This ticket does not send this message.');
    this.note(ticket);
    return { ...ticket, message };
  }

  private note({ chat, room }: ChatTicket): void {
    if (room === true) this.facts.rooms?.add(chat);
    else this.facts.rooms?.delete(chat);
  }

  async fileOf(token: unknown, caller: ChatCaller, message: string, id: string, ephemeralFile?: () => ChatFile): Promise<{ ticket: ChatTicket; file: ChatFile }> {
    const ticket = await this.check(token, caller);
    if (ticket.act === 'ephemeral') {
      if (parseId(message) === null || ephemeralFile === undefined) throw new ApiError('No such file.', 404);
      return { ticket, file: ephemeralFile() };
    }
    const file = ticket.act === 'send' && ticket.message === message ? ticket.files.find((f) => f.id === id) : undefined;
    if (file === undefined) throw new ApiError('No such file.', 404);
    return { ticket, file };
  }

  spend<T>(ticket: ChatTicket & { message?: string | null }, use: () => T): T {
    this.sweep();
    const key = ticket.act === 'ephemeral' ? `ephemeral:${ticket.chat}:${ticket.message ?? ''}` : ticket.id;
    if (this.spent.has(key)) throw refused('This message was already sent to the agent.');
    const used = use();
    this.spent.set(key, ticket.expiresAt);
    return used;
  }

  private sweep(): void {
    const now = this.facts.now();
    for (const [id, until] of this.spent) if (until + 60_000 < now) this.spent.delete(id);
  }
}
