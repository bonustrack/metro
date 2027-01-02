import type { RawData, WebSocket } from 'ws';
import { log } from '@metro-labs/core/log';
import { PHONE_BROWSER_PATH, PHONE_CLOSE, PHONE_TEXT_MAX, phoneAnswer, type PhoneCommand, type PhoneStep } from '@metro-labs/core/phone-browser';
import { ticketStore } from '@metro-labs/core/tickets';
import { ApiError } from '@metro-labs/http/api-error';
import type { ChatTicket } from '@metro-labs/http/chat-ticket';
import { idleWatch } from '../agent-user/agent-async.js';
import type { BrowserActor } from './browsers.js';
import { jpegOf } from './jpeg.js';
import type { Reply } from './page.js';

const CHECK_MS = 15_000;
const QUIET_MS = 30_000;
const COMING_MS = 20_000;
const LONGEST_MS = 6 * 60_000;
const TEXT_BYTES = 6 * PHONE_TEXT_MAX;

interface Grant {
  chat: string;
  user: string;
}

interface Link extends Grant {
  socket: WebSocket;
  busy: boolean;
  turn?: string | undefined;
  gone?: ApiError;
  heard?: (data: RawData, binary: boolean) => void;
  lost?: (why: ApiError) => void;
}

interface Host {
  allowed: (chat: string, proof: { by: string }) => Promise<boolean>;
  checkMs?: number;
  quietMs?: number;
  comingMs?: number;
}

const ASK = 'It opens by itself when they have this chat open in the Metro app. Ask the person to open this chat there, or to choose Phone browser in its menu, then call again.';
const unavailable = (why: string): ApiError => new ApiError(`${why} ${ASK}`, 409);
const notOpen = (): ApiError => unavailable('The phone browser is not open in this chat for the person you are answering.');
const stepsOf = (command: PhoneCommand): PhoneStep[] => (command.action === 'batch' ? command.steps : [command]);
const wantsImage = (command: PhoneCommand): boolean => stepsOf(command).some(({ action }) => action === 'screenshot' || action === 'zoom');
const ended = (command: PhoneCommand, { failed }: Reply): boolean => failed !== true && stepsOf(command).some((step) => step.action === 'close' && step.tab === undefined);

const nameOf = ({ chat, user }: Grant): string => `${chat} ${user}`;

function goneBecause(code: number): ApiError {
  if (code === PHONE_CLOSE.stopped) return new ApiError('The person stopped the phone browser. Do not ask for it again unless they want to go on: say what you did and what is left.', 409);
  if (code === PHONE_CLOSE.replaced) return unavailable('Another phone opened the phone browser in this chat and took the place of this one.');
  if (code === PHONE_CLOSE.access) return unavailable('The person’s access to this chat could not be confirmed.');
  return unavailable('The phone went away: Metro was closed or left, or the phone lost its connection.');
}

function read(data: RawData, binary: boolean, image: boolean): ReturnType<typeof phoneAnswer> {
  if (binary || !Buffer.isBuffer(data) || (!image && data.length > TEXT_BYTES)) return null;
  try {
    return phoneAnswer(JSON.parse(data.toString()));
  } catch {
    return null;
  }
}

function resultOf(answer: ReturnType<typeof phoneAnswer>, image: boolean): Reply {
  if (answer === null || 'busy' in answer || (answer.image !== undefined && !(image && jpegOf(answer.image)))) throw new ApiError('The phone sent an answer Metro cannot use. Take a snapshot to see where the page is.', 409);
  const { ok, text, image: data } = answer;
  return { text, ...(data === undefined ? {} : { image: data }), ...(ok ? {} : { failed: true }) };
}

export class Phones {
  private readonly links = new Map<string, Link>();
  private readonly tickets = ticketStore<Grant>(30_000, 128);
  private readonly stopped = new Map<string, string | undefined>();
  private readonly coming = new Set<() => void>();
  private last = 0;

  constructor(private readonly host: Host) {}

  private permitted({ chat, user }: Grant): Promise<boolean> {
    return this.host.allowed(chat, { by: user }).catch(() => false);
  }

  async mint({ chat, user, act, guest }: Pick<ChatTicket, 'chat' | 'user' | 'act' | 'guest'>): Promise<{ path: string }> {
    if (act !== 'view' || guest || !(await this.permitted({ chat, user }))) throw new ApiError('Only a member who can write in this chat can open the phone browser.', 403);
    return { path: `${PHONE_BROWSER_PATH}/${this.tickets.mint({ chat, user }).ticket}` };
  }

  take(key: string): ((socket: WebSocket) => void) | null {
    const grant = this.tickets.take(key);
    if (!grant) return null;
    return (socket) => {
      const link: Link = { ...grant, socket, busy: false };
      const refuse = (): void => { socket.close(PHONE_CLOSE.access, 'access'); };
      let heard = true;
      const check = setInterval(() => {
        if (!heard) { socket.terminate(); return; }
        heard = false;
        socket.ping();
        this.permitted(grant).then((ok) => { if (!ok) refuse(); }).catch(refuse);
      }, this.host.checkMs ?? CHECK_MS);
      socket.on('pong', () => { heard = true; });
      socket.on('error', () => { socket.terminate(); });
      socket.on('message', (data, binary) => { heard = true; link.heard?.(data, binary); });
      socket.once('close', (code) => {
        clearInterval(check);
        if (code === PHONE_CLOSE.stopped && this.links.get(link.chat) === link) this.stopped.set(nameOf(link), link.turn);
        this.drop(link, goneBecause(code));
      });
      this.permitted(grant).then((ok) => {
        if (!ok) refuse();
        else if (socket.readyState === socket.OPEN) this.join(link);
      }).catch(refuse);
    };
  }

  private join(link: Link): void {
    const old = this.links.get(link.chat);
    this.links.set(link.chat, link);
    this.stopped.delete(nameOf(link));
    for (const look of this.coming) look();
    if (!old) return;
    old.lost?.(goneBecause(PHONE_CLOSE.replaced));
    old.socket.close(PHONE_CLOSE.replaced, 'replaced');
  }

  private drop(link: Link, why: ApiError): void {
    link.gone = why;
    if (this.links.get(link.chat) === link) this.links.delete(link.chat);
    link.lost?.(why);
  }

  private linkOf({ chat, by }: BrowserActor): Link | null {
    const link = this.links.get(chat);
    return link?.user === by ? link : null;
  }

  private async arrival(actor: BrowserActor): Promise<Link> {
    const name = nameOf({ chat: actor.chat, user: actor.by });
    if (this.stopped.has(name) && this.stopped.get(name) === actor.turn) throw goneBecause(PHONE_CLOSE.stopped);
    const { promise, resolve, reject } = Promise.withResolvers<Link>();
    const look = (): void => {
      const link = this.linkOf(actor);
      if (link !== null) resolve(link);
    };
    const late = setTimeout(() => { reject(notOpen()); }, this.host.comingMs ?? COMING_MS);
    this.coming.add(look);
    try {
      return await promise;
    } finally {
      clearTimeout(late);
      this.coming.delete(look);
    }
  }

  async run(actor: BrowserActor, command: PhoneCommand): Promise<Reply> {
    const { chat } = actor;
    const link = this.linkOf(actor) ?? await this.arrival(actor);
    if (link.busy) throw new ApiError('Wait for the previous phone browser action to finish.', 409);
    link.busy = true;
    link.turn = actor.turn;
    try {
      if (!(await this.permitted(link))) link.socket.close(PHONE_CLOSE.access, 'access');
      if (this.links.get(chat) !== link || link.socket.readyState !== link.socket.OPEN) throw link.gone ?? notOpen();
      const reply = await this.ask(link, command);
      if (ended(command, reply)) this.drop(link, notOpen());
      return reply;
    } finally {
      link.busy = false;
    }
  }

  private async ask(link: Link, command: PhoneCommand): Promise<Reply> {
    const id = ++this.last;
    const image = wantsImage(command);
    const { promise, resolve, reject } = Promise.withResolvers<ReturnType<typeof phoneAnswer>>();
    const silent = (): void => { reject(unavailable('The phone did not answer in time. It may be locked or on another app, and the last step may or may not have run.')); };
    const quiet = idleWatch(this.host.quietMs ?? QUIET_MS, silent);
    const longest = setTimeout(silent, LONGEST_MS);
    link.lost = reject;
    link.heard = (data, binary) => {
      const answer = read(data, binary, image);
      if (answer !== null && answer.id !== id) return;
      if (answer !== null && 'busy' in answer) quiet.touch();
      else resolve(answer);
    };
    try {
      quiet.touch();
      link.socket.send(JSON.stringify({ id, command }));
      return resultOf(await promise, image);
    } finally {
      quiet.stop();
      clearTimeout(longest);
      delete link.lost;
      delete link.heard;
    }
  }

  stop(): void {
    for (const { socket } of this.links.values()) socket.close(1001, 'restarting');
    if (this.links.size > 0) log.info({ phones: this.links.size }, 'phone browser: closed for a stop');
  }
}
