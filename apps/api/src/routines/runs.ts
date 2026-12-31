import { newId } from '@metro-labs/core/ids';
import { errMsg, log } from '@metro-labs/core/log';
import { nextRun, ROUTINE_RUNS_KEPT, routineRuleOf, type RoutineRule } from '@metro-labs/core/routine';
import type { FetchLike } from '@metro-labs/core/oauth';
import { mayUseAgent } from '@metro-labs/connectors/db/agent-access';
import { membershipOf } from '@metro-labs/connectors/db/member-tokens';
import { openSecret, sealSecret } from '@metro-labs/connectors/secrets';
import { RUN_TOKEN_USE, type KeySource } from '@metro-labs/http/user-token';
import type { AccessClaims } from '../auth/signing-keys.js';
import { bodyOf, keysOf, type ChatsDeps } from '../chats/read.js';
import { sealBody, sealTitle, senderOf, sendTicket, type ChatKeys } from '../chats/model.js';
import { peopleOf } from '../db/chat-people.js';
import { appendMessage, chatAgentOf, type ChatRow, type MessageRow } from '../db/chats.js';
import { claimDue, insertRun, pruneRuns, setRunState, updateRoutine, type RoutinePause, type RoutineRow, type RunRow } from '../db/routines.js';

export interface RoutinesDeps extends ChatsDeps {
  keys: KeySource;
  mint: (claims: AccessClaims, now: number) => string;
  fetch: FetchLike;
  localFetch: FetchLike | null;
}

type Field = 'title' | 'prompt';

const START_MS = 20_000;
const TICK_MS = 30_000;
const DUE_MAX = 20;
const AT_ONCE = 4;
const HOST_RE = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{2,5})?$/i;
const LOCAL_RE = /^localhost:\d{2,5}$/;
const NO_ANSWER = "The agent's server did not answer.";
const NO_ADDRESS = "The agent's server has no address Metro can reach.";

export const sealField = (keys: ChatKeys, owner: string, id: string, field: Field, value: string): string => sealSecret(keys.seal, owner, `routine:${id}/${field}`, value, 'chat');

export function openField(keys: ChatKeys, row: RoutineRow, field: Field): string | null {
  try {
    const value = openSecret(keys.seal, row.owner, `routine:${row.id}/${field}`, row[field], 'chat');
    return typeof value === 'string' && value !== '' ? value : null;
  } catch {
    log.warn({ routine: row.id, field }, 'routines: a routine could not be opened');
    return null;
  }
}

export function ruleOf(row: RoutineRow): RoutineRule | null {
  try {
    return routineRuleOf(JSON.parse(row.rule));
  } catch {
    return null;
  }
}

export function nextOf(row: RoutineRow, after: number): number | null {
  const rule = ruleOf(row);
  return rule === null ? null : nextRun(rule, after);
}

function boxBase(host: string, local: boolean): string | null {
  if (!HOST_RE.test(host)) return null;
  if (LOCAL_RE.test(host)) return local ? `http://${host}` : null;
  return `https://${host}`;
}

async function callBox(deps: RoutinesDeps, host: string, token: string, body: { ticket: string; text: string }): Promise<string | null> {
  const base = boxBase(host, deps.localFetch !== null);
  const send = base?.startsWith('http://') === true ? deps.localFetch : deps.fetch;
  if (base === null || send === null) return NO_ADDRESS;
  try {
    const res = await send(`${base}/api/chat/turns`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(START_MS),
    });
    return res.ok ? null : `The agent's server refused the run (${String(res.status)}).`;
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'routines: the agent server could not be reached');
    return NO_ANSWER;
  }
}

interface Maker {
  admin: boolean;
  name: string;
  email: string | null;
}

interface Ready {
  host: string;
  maker: Maker;
  title: string;
  prompt: string;
}

async function pauseFor(deps: RoutinesDeps, routine: RoutineRow, paused: RoutinePause, now: number): Promise<null> {
  await updateRoutine(deps.db(), routine.id, { enabled: false, paused, nextAt: null }, now);
  log.info({ routine: routine.id, paused }, 'routines: a routine was paused');
  return null;
}

async function readyOf(deps: RoutinesDeps, keys: ChatKeys, routine: RoutineRow, now: number): Promise<Ready | null> {
  const db = deps.db();
  const member = await membershipOf(db, routine.owner, routine.createdBy);
  if (member === null) return pauseFor(deps, routine, 'maker_left', now);
  const agent = await chatAgentOf(db, routine.owner, routine.agent);
  if (agent?.kind !== 'box' || agent.host === null) return pauseFor(deps, routine, 'no_server', now);
  if (!(await mayUseAgent(db, routine.owner, agent.id, routine.createdBy))) return pauseFor(deps, routine, 'no_access', now);
  const title = openField(keys, routine, 'title');
  const prompt = openField(keys, routine, 'prompt');
  if (title === null || prompt === null) return null;
  const [person] = await peopleOf(db, [routine.createdBy]);
  return { host: agent.host, maker: { admin: member.admin, ...senderOf(person) }, title, prompt };
}

function runChat(keys: ChatKeys, routine: RoutineRow, ready: Ready, now: number): { chat: ChatRow; first: MessageRow } {
  const id = newId();
  const message = newId();
  const chat: ChatRow = { id, owner: routine.owner, agent: routine.agent, agents: [routine.agent], createdBy: routine.createdBy, title: sealTitle(keys, routine.owner, id, ready.title), shared: 'organization', orgAccess: 'read', public: false, createdAt: now, updatedAt: now, workersUntil: null, budget: null, stoppedSeq: 0 };
  const body = sealBody(keys, routine.owner, id, message, bodyOf({ text: ready.prompt, files: [], model: null }));
  return { chat, first: { id: message, chat: id, seq: 1, role: 'user', author: routine.createdBy, replyTo: null, answeredBy: null, body, at: now, asked: { [routine.agent]: null } } };
}

async function failed(deps: RoutinesDeps, keys: ChatKeys, chat: ChatRow, first: MessageRow, error: string, now: number): Promise<void> {
  const db = deps.db();
  const id = newId();
  await setRunState(db, chat.id, 'failed', error);
  await appendMessage(db, { id, chat: chat.id, role: 'assistant', author: null, replyTo: first.id, answeredBy: null, body: sealBody(keys, chat.owner, chat.id, id, { parts: [], state: 'error', error }), at: now, agent: chat.agent, forUser: first.author }, [first.id]);
}

async function send(deps: RoutinesDeps, keys: ChatKeys, routine: RoutineRow, ready: Ready, run: { chat: ChatRow; first: MessageRow }, now: number): Promise<string | null> {
  const role = ready.maker.admin ? 'admin' : 'member';
  const session = { userId: routine.createdBy, sessionId: `routine_${routine.id}`, organization: routine.owner, role, expiresAt: now };
  const ticket = sendTicket(keys, { chat: run.chat, session, name: ready.maker.name, email: ready.maker.email, admin: ready.maker.admin, group: true }, run.first.id, { text: ready.prompt, files: [] }, now);
  const token = deps.mint({ sub: routine.createdBy, sid: session.sessionId, org_id: routine.owner, role: 'member', agents: [routine.agent], use: RUN_TOKEN_USE }, now);
  return callBox(deps, ready.host, token, { ticket, text: ready.prompt });
}

export async function startRun(deps: RoutinesDeps, routine: RoutineRow, now: number): Promise<RunRow | null> {
  const keys = keysOf(deps);
  const ready = await readyOf(deps, keys, routine, now);
  if (ready === null) return null;
  const db = deps.db();
  const made = runChat(keys, routine, ready, now);
  const run: RunRow = { chat: made.chat.id, routine: routine.id, at: now, state: 'starting', error: null };
  await insertRun(db, made.chat, made.first, run);
  const error = await send(deps, keys, routine, ready, made, now);
  if (error === null) await setRunState(db, run.chat, 'running');
  else await failed(deps, keys, made.chat, made.first, error, deps.now());
  await pruneRuns(db, routine.id, ROUTINE_RUNS_KEPT, now).catch((err: unknown) => {
    log.warn({ routine: routine.id, err: errMsg(err) }, 'routines: old runs could not be removed');
  });
  deps.live?.chat(routine.owner, run.chat);
  deps.live?.routines(routine.owner);
  log.info({ routine: routine.id, chat: run.chat, started: error === null }, 'routines: a run was started');
  return { ...run, state: error === null ? 'running' : 'failed', error };
}

export async function runDue(deps: RoutinesDeps): Promise<number> {
  const now = deps.now();
  const due = await claimDue(deps.db(), now, DUE_MAX, (row) => nextOf(row, now));
  for (let at = 0; at < due.length; at += AT_ONCE) {
    await Promise.all(
      due.slice(at, at + AT_ONCE).map((routine) =>
        startRun(deps, routine, now).catch((err: unknown) => {
          log.warn({ routine: routine.id, err: errMsg(err) }, 'routines: a run could not be started');
        }),
      ),
    );
  }
  return due.length;
}

type Step = (deps: RoutinesDeps) => Promise<unknown>;

async function pass(deps: RoutinesDeps, steps: readonly Step[]): Promise<void> {
  for (const step of steps) {
    await step(deps).catch((err: unknown) => {
      log.warn({ err: errMsg(err) }, 'routines: a pass over the routines failed');
    });
  }
}

export function startLoop(deps: RoutinesDeps, steps: readonly Step[]): () => void {
  let busy = false;
  const tick = (): void => {
    if (busy) return;
    busy = true;
    const free = (): void => {
      busy = false;
    };
    pass(deps, steps).then(free, free);
  };
  const timer = setInterval(tick, TICK_MS);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}
