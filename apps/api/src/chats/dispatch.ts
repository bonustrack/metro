import { errMsg, log } from '@metro-labs/core/log';
import { membershipOf } from '@metro-labs/connectors/db/member-tokens';
import { RUN_TOKEN_USE } from '@metro-labs/http/user-token';
import { limitOf, spentIn } from '../db/chat-budget.js';
import { peopleOf } from '../db/chat-people.js';
import { claimRuns, FAILURES_MAX, freeRun, lastSeq, renewRun, startRun, type Claimed } from '../db/chat-runs.js';
import { reachIn } from '../db/chat-seats.js';
import { chatAgentOf, chatById, type ChatRow, type MessageRow } from '../db/chats.js';
import { callBox, type BoxAnswer, type BoxDeps } from './box.js';
import { batchOf, runWords, type Open } from './heard.js';
import { isGroup, memberAccess, pageTickets, senderOf, sendTicket, type TicketContext } from './model.js';
import { keysOf, type AgentsHook, type Caller } from './read.js';

const TICK_MS = 5_000;
const STARTS_MAX = 24;
const CALLS_AT_ONCE = 10;
const HELD_MS = 5_000;
const BUSY_MS = 15_000;
const AWAY_MS = 2 * 60_000;
const BUDGET_MS = 10 * 60_000;

type Free = Parameters<typeof freeRun>[2];

const REST: Free = { wakeAt: null };

interface Ready {
  person: string;
  seq: number;
  newest: string;
  host: string;
  text: string;
  context: string;
  ctx: TicketContext;
}

const personOf = (message: MessageRow): string | null => (message.role === 'user' ? message.author : (message.forUser ?? null));

async function contextFor(deps: BoxDeps, row: ChatRow, claimed: Claimed, person: string, now: number): Promise<TicketContext | null> {
  const db = deps.db();
  const [member, reach] = await Promise.all([membershipOf(db, row.owner, person), reachIn(db, row, person)]);
  if (member === null || memberAccess(row, person, reach) !== 'write') return null;
  const [sender] = await peopleOf(db, [person]);
  const session = { userId: person, sessionId: `run_${claimed.run}`, organization: row.owner, role: member.admin ? 'admin' : 'member', expiresAt: now };
  return { chat: row, agent: claimed.agent, session, ...senderOf(sender), admin: member.admin, group: isGroup(row, reach.seats.map((seat) => seat.user), reach.roles) };
}

async function overBudget(deps: BoxDeps, row: ChatRow, now: number): Promise<boolean> {
  return (await spentIn(deps.db(), row.owner, row.id, now)).micros >= limitOf(row.budget);
}

async function hostOf(deps: BoxDeps, row: ChatRow, agent: string): Promise<string | null> {
  const box = await chatAgentOf(deps.db(), row.owner, agent);
  return box?.kind === 'box' ? box.host : null;
}

const isIn = (row: ChatRow | null, agent: string): row is ChatRow => row !== null && row.agents.length > 1 && row.agents.includes(agent);

async function readyOf(deps: BoxDeps, claimed: Claimed, now: number): Promise<Ready | Free> {
  const db = deps.db();
  const row = await chatById(db, claimed.chat);
  if (!isIn(row, claimed.agent)) return REST;
  const seq = await lastSeq(db, row.id);
  if (claimed.tries >= FAILURES_MAX) return { wakeAt: null, cursor: seq };
  const open: Open = { row, keys: keysOf(deps) };
  const { items, omitted, newest } = await batchOf(db, open, claimed.agent, { after: claimed.cursor, before: seq + 1 });
  const person = newest === null ? null : personOf(newest);
  if (newest === null || person === null) return REST;
  const [host, ctx] = await Promise.all([hostOf(deps, row, claimed.agent), contextFor(deps, row, claimed, person, now)]);
  if (host === null || ctx === null) return REST;
  if (await overBudget(deps, row, now)) return { wakeAt: now + BUDGET_MS };
  return { person, seq, newest: newest.id, host, text: await runWords(db, row, claimed.agent, omitted), context: JSON.stringify(items), ctx };
}

const tokenFor = (deps: BoxDeps, owner: string, agent: string, user: string, sid: string, now: number): string => deps.mint({ sub: user, sid, org_id: owner, role: 'member', agents: [agent], use: RUN_TOKEN_USE }, now);

function waitAfter(answer: BoxAnswer, now: number): Free | null {
  if (typeof answer === 'number' && answer >= 200 && answer < 300) return null;
  return { wakeAt: now + (answer === 409 || answer === 429 ? BUSY_MS : AWAY_MS) };
}

async function begin(deps: BoxDeps, claimed: Claimed): Promise<void> {
  const db = deps.db();
  const ready = await readyOf(deps, claimed, deps.now());
  if (!('ctx' in ready)) return freeRun(db, claimed, ready);
  if (!(await startRun(db, claimed, ready.seq, ready.person))) return;
  const { ctx, text, context } = ready;
  deps.live?.chat(ctx.chat.owner, claimed.chat);
  const now = deps.now();
  const ticket = sendTicket(keysOf(deps), ctx, claimed.run, { text, files: [] }, now, context, 'run');
  const answer = await callBox(deps, ready.host, tokenFor(deps, ctx.chat.owner, claimed.agent, ready.person, ctx.session.sessionId ?? claimed.run, now), '/api/chat/turns', { ticket, text, context, message: ready.newest });
  const wait = waitAfter(answer, deps.now());
  if (wait === null) await renewRun(db, claimed.chat, claimed.agent, claimed.run, deps.now());
  else {
    await freeRun(db, claimed, wait);
    deps.live?.chat(ctx.chat.owner, claimed.chat);
  }
  log.info({ chat: claimed.chat, agent: claimed.agent, run: claimed.run, seq: ready.seq, tries: claimed.tries, answer }, 'chats: an agent was given what it had not read in a chat');
}

async function tellStop(deps: BoxDeps, chat: ChatRow, agent: string, by: string): Promise<void> {
  const host = await hostOf(deps, chat, agent);
  if (host === null) return;
  const now = deps.now();
  const session = { userId: by, sessionId: `stop_${chat.id}`, organization: chat.owner, role: 'member', expiresAt: now };
  const { ticket } = pageTickets(keysOf(deps), { chat, agent, session, name: '', email: null, admin: false, group: true }, 'write', now);
  const answer = await callBox(deps, host, tokenFor(deps, chat.owner, agent, by, session.sessionId, now), '/api/chat/live/stop', { ticket, all: true });
  log.info({ chat: chat.id, agent, answer }, 'chats: an agent was told to stop in a chat');
}

async function heldAt(deps: BoxDeps, chat: ChatRow, agent: string, message: string, { session, guest }: Caller): Promise<BoxAnswer> {
  const host = await hostOf(deps, chat, agent);
  if (host === null) return 404;
  const now = deps.now();
  const { watch } = pageTickets(keysOf(deps), { chat, agent, session, name: '', email: null, admin: false, group: true, guest: guest === true }, 'read', now);
  const claims = { sub: session.userId, sid: `held_${message}` };
  const token = deps.mint(guest === true ? claims : { ...claims, org_id: chat.owner, role: 'member', agents: [agent] }, now);
  return callBox(deps, host, token, `/api/chat/turns/${message}/events`, { ticket: watch, after: 0 }, HELD_MS);
}

export class AgentDispatch implements AgentsHook {
  private starting = 0;
  private claiming = false;
  private more = false;

  constructor(private readonly deps: BoxDeps) {}

  start(): () => void {
    const timer = setInterval(this.wake, TICK_MS);
    timer.unref();
    return () => { clearInterval(timer); };
  }

  readonly wake = (): void => {
    this.more = true;
    if (this.claiming) return;
    this.claiming = true;
    const free = (): void => {
      this.claiming = false;
      if (this.more) this.wake();
    };
    this.claim().then(free, (err: unknown) => {
      log.warn({ err: errMsg(err) }, 'chats: which agents have something to read could not be looked up');
      this.more = false;
      free();
    });
  };

  readonly halt = (chat: ChatRow, agents: readonly string[], by: string): void => {
    this.stopEach(chat, [...agents], by).catch((err: unknown) => {
      log.warn({ chat: chat.id, err: errMsg(err) }, 'chats: the agents of a chat could not be told to stop, so what they send late is refused');
    });
  };

  readonly held: AgentsHook['held'] = async (chat, agents, message, by) => {
    for (let at = 0; at < agents.length; at += CALLS_AT_ONCE) {
      const answers = (await Promise.all(agents.slice(at, at + CALLS_AT_ONCE).map((agent) => heldAt(this.deps, chat, agent, message, by)))).filter((answer) => answer !== 404);
      if (answers.length > 0) return answers.includes(200) ? 'yes' : 'unsure';
    }
    return 'no';
  };

  private async claim(): Promise<void> {
    while (this.more) {
      this.more = false;
      const room = STARTS_MAX - this.starting;
      const claimed = room <= 0 ? [] : await claimRuns(this.deps.db(), this.deps.now(), room);
      for (const one of claimed) this.launch(one);
      if (claimed.length > 0) this.more = true;
    }
  }

  private launch(claimed: Claimed): void {
    this.starting += 1;
    const free = (): void => {
      const full = this.starting >= STARTS_MAX;
      this.starting -= 1;
      if (full) this.wake();
    };
    begin(this.deps, claimed).then(free, (err: unknown) => {
      log.warn({ chat: claimed.chat, agent: claimed.agent, err: errMsg(err) }, 'chats: an agent could not be given what it had not read, so Metro tries again when its time ends');
      free();
    });
  }

  private async stopEach(chat: ChatRow, agents: readonly string[], by: string): Promise<void> {
    for (let at = 0; at < agents.length; at += CALLS_AT_ONCE) await Promise.all(agents.slice(at, at + CALLS_AT_ONCE).map((agent) => tellStop(this.deps, chat, agent, by)));
  }
}
