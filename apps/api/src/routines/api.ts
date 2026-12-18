import type { IncomingMessage, ServerResponse } from 'node:http';
import { CHAT_TEXT_MAX } from '@metro-labs/core/chat';
import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { nextRun, ROUTINE_PROMPT_MAX, ROUTINE_RUNS_KEPT, ROUTINE_TITLE_MAX, ROUTINES_PER_ORGANIZATION_MAX, routineRuleOf, type RoutineRule, type RunState } from '@metro-labs/core/routine';
import { ApiError } from '@metro-labs/http/api-error';
import { apiFailure, cors, readJsonBody, sendJson } from '@metro-labs/http/api-http';
import { egressFetch } from '@metro-labs/connectors/egress';
import { mintAccessToken, type AuthKeys } from '../auth/signing-keys.js';
import type { ChatsApiDeps } from '../chats/api.js';
import { keysOf, type Caller } from '../chats/read.js';
import type { ChatKeys } from '../chats/model.js';
import { chatAgentOf, peopleOf } from '../db/chats.js';
import { deleteRoutine, insertRoutine, lastRunsOf, routineCount, routineOf, routinesOf, runsOf, updateRoutine, type RoutineChange, type RoutinePause, type RoutineRow, type RunRow } from '../db/routines.js';
import { callerOf } from '../server-route.js';
import { addMemoryRoutines } from './memory.js';
import { openField, ruleOf, runDue, sealField, startLoop, startRun, type RoutinesDeps } from './runs.js';

export const startRoutines = (deps: RoutinesDeps): (() => void) => startLoop(deps, [addMemoryRoutines, runDue]);

const BODY_MAX = 128 * 1024;
const ID = '([A-Za-z0-9_-]{11})';
const PROMPT_MAX = Math.min(ROUTINE_PROMPT_MAX, CHAT_TEXT_MAX);
const STARTING_MS = 10 * 60_000;
const RUNNING_MS = 130 * 60_000;
const RUN_AGAIN_MS = 60_000;
const UNREADABLE = 'This routine could not be read.';
const NOT_STARTED = 'The run did not start.';
const NEVER_ENDED = 'The agent never finished this run.';
const BAD_RULE = 'rule says when the routine runs: every hour, day, week or month, with a time and a time zone';

const BOX_LIMITS = { bodyMax: 256 * 1024, idleMs: 20_000 };

export function routinesDeps(chats: ChatsApiDeps, auth: AuthKeys): RoutinesDeps {
  const local = process.env.METRO_LOCAL_AGENTS === '1';
  if (local) log.warn('routines: METRO_LOCAL_AGENTS is on, so a routine may call an agent server on localhost over plain http');
  return { ...chats, mint: (claims, now) => mintAccessToken(auth, claims, now), fetch: egressFetch(undefined, BOX_LIMITS), localFetch: local ? (url, init) => fetch(url, init) : null };
}

export interface RunView {
  chat: string;
  at: number;
  state: RunState;
  error: string | null;
}

export interface RoutineView {
  id: string;
  agent: string;
  title: string;
  rule: RoutineRule | null;
  enabled: boolean;
  paused: RoutinePause | null;
  nextAt: number | null;
  lastAt: number | null;
  createdAt: number;
  by: { id: string; name: string | null };
  manage: boolean;
  last: RunView | null;
}

export interface RoutinePage {
  routine: RoutineView & { prompt: string | null };
  runs: RunView[];
}

function runView(run: RunRow, now: number): RunView {
  const age = now - run.at;
  if (run.state === 'starting' && age > STARTING_MS) return { chat: run.chat, at: run.at, state: 'failed', error: NOT_STARTED };
  if (run.state === 'running' && age > RUNNING_MS) return { chat: run.chat, at: run.at, state: 'failed', error: NEVER_ENDED };
  return { chat: run.chat, at: run.at, state: run.state, error: run.error };
}

const canManage = (row: RoutineRow, caller: Caller): boolean => row.createdBy === caller.session.userId || caller.session.role === 'admin';

interface Facts {
  keys: ChatKeys;
  caller: Caller;
  names: ReadonlyMap<string, string | null>;
  last: RunRow | undefined;
  now: number;
}

function routineView(row: RoutineRow, { keys, caller, names, last, now }: Facts): RoutineView {
  return {
    id: row.id,
    agent: row.agent,
    title: openField(keys, row, 'title') ?? UNREADABLE,
    rule: ruleOf(row),
    enabled: row.enabled,
    paused: row.paused,
    nextAt: row.enabled ? row.nextAt : null,
    lastAt: row.lastAt,
    createdAt: row.createdAt,
    by: { id: row.createdBy, name: names.get(row.createdBy) ?? null },
    manage: canManage(row, caller),
    last: last === undefined ? null : runView(last, now),
  };
}

async function namesOf(deps: RoutinesDeps, rows: readonly RoutineRow[]): Promise<Map<string, string | null>> {
  const people = await peopleOf(deps.db(), [...new Set(rows.map((row) => row.createdBy))]);
  return new Map(people.map((person) => [person.id, person.name]));
}

async function listRoutines(deps: RoutinesDeps, caller: Caller): Promise<{ routines: RoutineView[] }> {
  const keys = keysOf(deps);
  const rows = await routinesOf(deps.db(), caller.owner);
  const [names, lasts] = await Promise.all([namesOf(deps, rows), lastRunsOf(deps.db(), rows.map((row) => row.id))]);
  const now = deps.now();
  return { routines: rows.map((row) => routineView(row, { keys, caller, names, last: lasts.get(row.id), now })) };
}

async function found(deps: RoutinesDeps, caller: Caller, rawId: string): Promise<RoutineRow> {
  const id = parseId(rawId);
  const row = id === null ? null : await routineOf(deps.db(), caller.owner, id);
  if (row === null) throw new ApiError('no such routine', 404);
  return row;
}

async function managed(deps: RoutinesDeps, caller: Caller, rawId: string): Promise<RoutineRow> {
  const row = await found(deps, caller, rawId);
  if (!canManage(row, caller)) throw new ApiError('Only the person who made this routine or an admin can change it.', 403);
  return row;
}

async function pageOf(deps: RoutinesDeps, caller: Caller, row: RoutineRow): Promise<RoutinePage> {
  const keys = keysOf(deps);
  const [names, runs] = await Promise.all([namesOf(deps, [row]), runsOf(deps.db(), row.id, ROUTINE_RUNS_KEPT)]);
  const now = deps.now();
  return { routine: { ...routineView(row, { keys, caller, names, last: runs[0], now }), prompt: openField(keys, row, 'prompt') }, runs: runs.map((run) => runView(run, now)) };
}

const readRoutine = async (deps: RoutinesDeps, caller: Caller, rawId: string): Promise<RoutinePage> => pageOf(deps, caller, await found(deps, caller, rawId));

function titleOf(value: unknown): string {
  const title = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (title === '' || title.length > ROUTINE_TITLE_MAX) throw new ApiError(`title must be 1 to ${String(ROUTINE_TITLE_MAX)} characters`, 400);
  return title;
}

function promptOf(value: unknown): string {
  const prompt = typeof value === 'string' ? value.trim() : '';
  if (prompt === '' || prompt.length > PROMPT_MAX) throw new ApiError(`prompt must be 1 to ${String(PROMPT_MAX)} characters`, 400);
  return prompt;
}

function ruleFrom(value: unknown): RoutineRule {
  const rule = routineRuleOf(value);
  if (rule === null) throw new ApiError(BAD_RULE, 400);
  return rule;
}

async function agentOf(deps: RoutinesDeps, owner: string, value: unknown): Promise<string> {
  const id = parseId(value);
  const agent = id === null ? null : await chatAgentOf(deps.db(), owner, id);
  if (agent === null) throw new ApiError('no such agent', 404);
  if (agent.kind !== 'box' || agent.host === null) throw new ApiError('Only an agent with a server can run a routine for now.', 409);
  return agent.id;
}

async function createRoutine(deps: RoutinesDeps, caller: Caller, body: unknown): Promise<RoutinePage> {
  const input = isRecord(body) ? body : {};
  const keys = keysOf(deps);
  const [title, prompt, rule] = [titleOf(input.title), promptOf(input.prompt), ruleFrom(input.rule)];
  const agent = await agentOf(deps, caller.owner, input.agent);
  if ((await routineCount(deps.db(), caller.owner)) >= ROUTINES_PER_ORGANIZATION_MAX) throw new ApiError(`This organization has ${String(ROUTINES_PER_ORGANIZATION_MAX)} routines. Delete one to add another.`, 409);
  const now = deps.now();
  const id = newId();
  const row: RoutineRow = {
    id,
    owner: caller.owner,
    agent,
    createdBy: caller.session.userId,
    title: sealField(keys, caller.owner, id, 'title', title),
    prompt: sealField(keys, caller.owner, id, 'prompt', prompt),
    rule: JSON.stringify(rule),
    enabled: true,
    paused: null,
    nextAt: nextRun(rule, now),
    lastAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await insertRoutine(deps.db(), row);
  log.info({ routine: id, agent, by: caller.session.userId, every: rule.every }, 'routines: a routine was added');
  return pageOf(deps, caller, row);
}

function enabledOf(value: unknown): boolean | undefined {
  if (value === undefined || typeof value === 'boolean') return value;
  throw new ApiError('enabled must be true or false', 400);
}

function textChange(keys: ChatKeys, row: RoutineRow, input: Record<string, unknown>): RoutineChange {
  const change: RoutineChange = {};
  if (input.title !== undefined) change.title = sealField(keys, row.owner, row.id, 'title', titleOf(input.title));
  if (input.prompt !== undefined) change.prompt = sealField(keys, row.owner, row.id, 'prompt', promptOf(input.prompt));
  return change;
}

function changeOf(keys: ChatKeys, row: RoutineRow, input: Record<string, unknown>, now: number): RoutineChange {
  const change = textChange(keys, row, input);
  const rule = input.rule === undefined ? ruleOf(row) : ruleFrom(input.rule);
  if (input.rule !== undefined) change.rule = JSON.stringify(rule);
  const enabled = enabledOf(input.enabled) ?? row.enabled;
  if (input.enabled !== undefined) Object.assign(change, { enabled, paused: null });
  if (input.rule !== undefined || input.enabled !== undefined) change.nextAt = enabled && rule !== null ? nextRun(rule, now) : null;
  return change;
}

async function changeRoutine(deps: RoutinesDeps, caller: Caller, rawId: string, body: unknown): Promise<RoutinePage> {
  const row = await managed(deps, caller, rawId);
  const now = deps.now();
  const change = changeOf(keysOf(deps), row, isRecord(body) ? body : {}, now);
  if (Object.keys(change).length > 0) await updateRoutine(deps.db(), row.id, change, now);
  log.info({ routine: row.id, by: caller.session.userId, fields: Object.keys(change) }, 'routines: a routine changed');
  return pageOf(deps, caller, { ...row, ...change, updatedAt: now });
}

async function removeRoutine(deps: RoutinesDeps, caller: Caller, rawId: string): Promise<{ deleted: true }> {
  const row = await managed(deps, caller, rawId);
  const runs = await deleteRoutine(deps.db(), row.id, deps.now());
  log.info({ routine: row.id, by: caller.session.userId, runs }, 'routines: a routine was deleted');
  return { deleted: true };
}

async function runRoutine(deps: RoutinesDeps, caller: Caller, rawId: string): Promise<RoutinePage> {
  const row = await managed(deps, caller, rawId);
  const now = deps.now();
  const [last] = await runsOf(deps.db(), row.id, 1);
  if (last !== undefined && now - last.at < RUN_AGAIN_MS) throw new ApiError('This routine just ran. Try again in a minute.', 409);
  const run = await startRun(deps, row, now);
  const after = await found(deps, caller, rawId);
  if (run === null && after.paused === 'maker_left') throw new ApiError('The person who made this routine left the organization, so it cannot run.', 409);
  if (run === null) throw new ApiError('This routine cannot run: its agent has no server, or the routine could not be read.', 409);
  return pageOf(deps, caller, after);
}

type Handler = (deps: RoutinesDeps, caller: Caller, params: string[], req: IncomingMessage) => Promise<unknown>;

interface Route {
  path: RegExp;
  methods: Partial<Record<string, Handler>>;
}

const body = (req: IncomingMessage): Promise<unknown> => readJsonBody(req, BODY_MAX);

const ROUTES: Route[] = [
  {
    path: /^\/api\/routines\/?$/,
    methods: {
      GET: (deps, caller) => listRoutines(deps, caller),
      POST: async (deps, caller, _p, req) => createRoutine(deps, caller, await body(req)),
    },
  },
  {
    path: new RegExp(`^/api/routines/${ID}$`),
    methods: {
      GET: (deps, caller, [id = '']) => readRoutine(deps, caller, id),
      PATCH: async (deps, caller, [id = ''], req) => changeRoutine(deps, caller, id, await body(req)),
      DELETE: (deps, caller, [id = '']) => removeRoutine(deps, caller, id),
    },
  },
  {
    path: new RegExp(`^/api/routines/${ID}/run$`),
    methods: { POST: (deps, caller, [id = '']) => runRoutine(deps, caller, id) },
  },
];

async function answer(req: IncomingMessage, deps: RoutinesDeps, handler: Handler, params: string[]): Promise<unknown> {
  const caller = await callerOf(req, deps.keys);
  const result = await handler(deps, caller, params, req);
  if (req.method !== 'GET') deps.live?.routines(caller.owner);
  return result;
}

export function handleRoutinesRequest(req: IncomingMessage, res: ServerResponse, deps: RoutinesDeps): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  const route = ROUTES.find((r) => r.path.test(path));
  if (route === undefined) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors(req)).end();
    return true;
  }
  const handler = route.methods[req.method ?? ''];
  if (handler === undefined) {
    sendJson(req, res, 405, { error: 'method not allowed' });
    return true;
  }
  const params = route.path.exec(path)?.slice(1) ?? [];
  answer(req, deps, handler, params)
    .then((result) => {
      sendJson(req, res, 200, result);
    })
    .catch((err: unknown) => {
      apiFailure(req, res, err, 'routines');
    });
  return true;
}
