import type { WebSocket } from 'ws';
import { BROWSER_PATH, type BrowserCommand } from '@metro-labs/core/chat-tools';
import { newId } from '@metro-labs/core/ids';
import { log } from '@metro-labs/core/log';
import { ticketStore } from '@metro-labs/core/tickets';
import { webPage } from '@metro-labs/core/public-host';
import { ApiError } from '@metro-labs/http/api-error';
import type { ChatTicket } from '@metro-labs/http/chat-ticket';
import { idleWatch, type IdleWatch } from '../agent-user/agent-async.js';
import type { Reply } from './page.js';
import { startBrowser, type BrowserSession } from './session.js';

const CAP = 2;
const IDLE_MS = 5 * 60_000;
const CHECK_MS = 15_000;

export interface BrowserActor {
  chat: string;
  stream: string;
  by: string;
  turn?: string;
}

interface Grant {
  chat: string;
  id: string;
  token: string;
  until: number;
}

interface Slot {
  actor: BrowserActor;
  id: string;
  opening: Promise<BrowserSession>;
  active?: BrowserSession;
  closing?: Promise<void>;
  idle: IdleWatch;
  lease: ReturnType<typeof setInterval>;
  busy: boolean;
}

interface Host {
  show: (chat: string, id: string | null) => void;
  allowed: (chat: string, proof: { by: string } | { ticket: string }) => Promise<boolean>;
  start?: typeof startBrowser;
  idleMs?: number;
  checkMs?: number;
}

const belongsTo = (actor: BrowserActor, by: string, stream: string): boolean => actor.stream === stream && actor.by === by;
const gone = (): ApiError => new ApiError('No browser is open in this chat. Use open with a public URL.', 404);
const denied = (): ApiError => new ApiError('You need access to this chat to watch.', 403);

export class Browsers {
  private readonly slots = new Map<string, Slot>();
  private readonly tickets = ticketStore<Grant>(30_000, 128);
  private stopped = false;

  constructor(private readonly host: Host) {}

  private permitted(chat: string, proof: { by: string } | { ticket: string }): Promise<boolean> {
    return this.host.allowed(chat, proof).catch(() => false);
  }

  private make(actor: BrowserActor): Slot {
    const { chat, by } = actor;
    if (this.slots.size >= CAP) throw new ApiError('Two chats already have browsers open on this server. Try again later.', 409);
    const ended = (): void => {
      if (this.slots.get(chat) === slot) this.close(chat).catch(() => { log.warn('browser: cleanup failed'); });
    };
    const lease = setInterval(() => {
      this.permitted(chat, { by }).then((ok) => { if (!ok) ended(); }).catch(ended);
    }, this.host.checkMs ?? CHECK_MS);
    const slot: Slot = {
      actor, id: newId(), busy: false, lease, idle: idleWatch(this.host.idleMs ?? IDLE_MS, ended),
      opening: this.permitted(chat, { by }).then((ok) => {
        if (!ok || slot.closing) throw gone();
        return (this.host.start ?? startBrowser)(ended);
      }),
    };
    this.slots.set(chat, slot);
    return slot;
  }

  private async ready(chat: string, slot: Slot): Promise<BrowserSession> {
    try {
      const browser = await slot.opening;
      if (slot.closing) throw gone();
      if (!slot.active) {
        slot.active = browser;
        this.host.show(chat, slot.id);
      }
      return browser;
    } catch (err) {
      if (this.slots.get(chat) === slot) await this.close(chat);
      throw err;
    }
  }

  private async recheck(slot: Slot): Promise<void> {
    const { by, chat } = slot.actor;
    if (await this.permitted(chat, { by })) return;
    if (this.slots.get(chat) === slot) await this.close(chat);
    throw gone();
  }

  private forAction(actor: BrowserActor, command: BrowserCommand, current: Slot | undefined): Slot {
    const opens = 'url' in command;
    if (opens && !webPage(command.url)) throw new ApiError('Use a public HTTP or HTTPS URL without credentials.', 400);
    if (this.stopped || (!current && !opens)) throw gone();
    const slot = current ?? this.make(actor);
    if (slot.closing) throw gone();
    if (slot.busy) throw new ApiError('Wait for the previous browser action to finish.', 409);
    return slot;
  }

  async run(actor: BrowserActor, command: BrowserCommand): Promise<Reply> {
    const { chat, by, stream } = actor;
    const current = this.slots.get(chat);
    if (current && !belongsTo(current.actor, by, stream)) throw gone();
    if (command.action === 'close') {
      await this.close(chat);
      return { text: 'Browser closed.' };
    }
    const slot = this.forAction(actor, command, current);
    slot.busy = true;
    slot.idle.touch();
    try {
      if (current) await this.recheck(slot);
      const browser = await this.ready(chat, slot);
      return await browser.run(command);
    } finally {
      slot.busy = false;
      slot.idle.touch();
    }
  }

  async mint(ticket: Pick<ChatTicket, 'chat' | 'user' | 'act' | 'expiresAt'>, token: unknown, id: unknown): Promise<{ path: string }> {
    const { chat, act, expiresAt: until } = ticket;
    if (typeof token !== 'string' || (act !== 'watch' && act !== 'view')) throw denied();
    const slot = this.slots.get(chat);
    if (!slot?.active || slot.id !== id || slot.closing) throw gone();
    if (!(await this.permitted(chat, { ticket: token })) || until <= Date.now()) throw denied();
    const issued = this.tickets.mint({ chat, id: slot.id, token, until });
    return { path: `${BROWSER_PATH}/${issued.ticket}` };
  }

  take(key: string): ((socket: WebSocket) => void) | null {
    const grant = this.tickets.take(key);
    if (!grant || !this.current(grant)) return null;
    return (socket) => {
      socket.on('error', () => { socket.terminate(); });
      const refuse = (): void => { socket.close(4003, 'access'); };
      const renew = setTimeout(() => { socket.close(4001, 'renew'); }, grant.until - Date.now());
      const allowed = (): Promise<boolean> => this.permitted(grant.chat, { ticket: grant.token });
      const check = setInterval(() => {
        allowed().then((ok) => { if (!ok) refuse(); }).catch(refuse);
      }, this.host.checkMs ?? CHECK_MS);
      socket.once('close', () => { clearTimeout(renew); clearInterval(check); });
      allowed().then((ok) => {
        const browser = this.current(grant);
        if (!ok || !browser) refuse();
        else if (socket.readyState === socket.OPEN) browser.watch(socket);
      }).catch(refuse);
    };
  }

  private current(grant: Grant): BrowserSession | undefined {
    const slot = this.slots.get(grant.chat);
    return slot && !slot.closing && slot.id === grant.id && grant.until > Date.now() ? slot.active : undefined;
  }

  endStream(stream: string): void {
    for (const [chat, slot] of this.slots) {
      if (slot.actor.stream === stream) this.close(chat).catch(() => { log.warn('browser: stream cleanup failed'); });
    }
  }

  async close(chat: string): Promise<void> {
    const slot = this.slots.get(chat);
    if (!slot) return;
    if (slot.closing) return slot.closing;
    clearInterval(slot.lease);
    slot.idle.stop();
    if (slot.active) this.host.show(chat, null);
    slot.closing = slot.opening.then((browser) => browser.stop(), () => undefined).finally(() => { this.slots.delete(chat); });
    return slot.closing;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await Promise.all([...this.slots.keys()].map((chat) => this.close(chat)));
  }
}
