import { isRecord } from '@metro-labs/core/is-record';
import { modelFamily, superseded } from '@metro-labs/core/model-family';
import { AGY_RUNTIME, CODEX_RUNTIME } from '@metro-labs/core/runner-link';
import { WORKER_PREFIX, workerChoice, type WorkerRuntime, type WorkerStart } from '@metro-labs/core/worker-choice';
import { connectionModels } from '@metro-labs/connectors/connection-models';
import type { ModelConnectionRow } from '@metro-labs/connectors/db/models';
import { ListCache } from '@metro-labs/connectors/list-cache';
import { agentConnection } from '@metro-labs/connectors/model-agent';
import type { ListedModel } from '@metro-labs/connectors/model-lists';
import { refreshModelConnection, tokenStale, type ModelRefreshDeps } from '@metro-labs/connectors/model-refresh';
import { deliveredConnection } from '@metro-labs/inference/delivered';
import { holdOf } from '@metro-labs/inference/fallback';
import { GatewayError } from '@metro-labs/inference/forward';
import { GEMINI_AGY_ONLY, notReady, prefixedModel, routeConnections, type Connection, type ModelSetup, type Route } from '@metro-labs/inference/model-config';

const PAGE = 20;
const MAX_NOTES = 10;
const SIGNED_OUT = 'Signed out or missing a key.';
const NO_LIST = 'The provider could not list its models. Try again later.';
const NO_MODEL = 'No available account lists this worker model. Search worker_models again.';
const SMALL = /\b(?:mini|nano|lite|small|fast|flash|haiku|instant|turbo|micro|tiny)\b/i;

interface Account {
  connection: Connection;
  models: ListedModel[];
  error: string | null;
}

interface Option {
  id: string;
  choice: string;
  family: string;
  name: string;
  unavailable: string | null;
  runtime?: WorkerRuntime;
}

const runtimeOf = ({ provider }: Connection): WorkerRuntime => (provider === 'codex' ? CODEX_RUNTIME : provider === 'gemini' ? AGY_RUNTIME : 'claude');

function missing(route: Route, runner: boolean): string | null {
  const reason = notReady(route);
  return runner && reason === GEMINI_AGY_ONLY ? null : reason;
}

const blocked = (route: Route, runner: boolean): string | null => missing(route, runner) ?? holdOf(route)?.reason ?? null;
const visible = (connection: Connection, model: ListedModel): boolean => !(connection.provider === 'openrouter' && connection.zdr && model.zdr === false);

function optionsOf(accounts: Account[], runner: boolean): Option[] {
  const found = new Map<string, Option>();
  for (const { connection, models } of accounts) {
    for (const model of models) {
      const choice = `${connection.provider}:${model.id}`;
      if (found.get(choice)?.unavailable === null || workerChoice(WORKER_PREFIX + choice) !== choice || !visible(connection, model)) continue;
      const name = model.name.slice(0, 128);
      found.set(choice, { id: model.id, choice, name, family: modelFamily(`${model.id} ${name}`), unavailable: blocked({ connection, model: model.id }, runner), ...(runner ? { runtime: runtimeOf(connection) } : {}) });
    }
  }
  return [...found.values()];
}

function leaders(options: Option[]): Option[] {
  const ready = options.filter((row) => row.unavailable === null);
  const older = superseded(ready);
  const best = new Map<string, Option>();
  for (const row of ready) {
    if (older.has(row)) continue;
    const prior = best.get(row.family);
    if (prior === undefined || (SMALL.test(`${prior.id} ${prior.name}`) && !SMALL.test(`${row.id} ${row.name}`))) best.set(row.family, row);
  }
  return [...best.values()];
}

function results(accounts: Account[], query: string, offset: number, runner: boolean) {
  const options = optionsOf(accounts, runner);
  const words = query.toLowerCase().split(/\s+/);
  const matches = options.filter(({ choice, name, family }) => words.every((word) => `${choice} ${name} ${family}`.toLowerCase().includes(word)));
  const exact = matches.findIndex((row) => row.choice === query || row.id === query);
  if (exact > 0) matches.unshift(...matches.splice(exact, 1));
  const page = matches.slice(offset, offset + PAGE);
  const notes = new Set(accounts.flatMap(({ connection, error }) => {
    const reasons = [error, connection.provider === 'gemini' && !runner ? GEMINI_AGY_ONLY : null];
    return reasons.flatMap((reason) => reason === null ? [] : [`${connection.provider}: ${reason}`]);
  }));
  return { leaders: query === '' && offset === 0 ? leaders(options) : [], matches: page, total: matches.length, next: offset + PAGE < matches.length ? offset + PAGE : null, notes: [...notes].slice(0, MAX_NOTES) };
}

export class WorkerCatalog {
  private readonly lists: ListCache;

  constructor(private readonly deps: ModelRefreshDeps) {
    this.lists = new ListCache(deps.now);
  }

  private async account(row: ModelConnectionRow): Promise<Account | null> {
    const { key, now } = this.deps;
    let connection = deliveredConnection(agentConnection(key, row));
    if (connection === null) return null;
    try {
      const fresh = tokenStale(key, row, now()) ? await refreshModelConnection(this.deps, row.owner, row.id) : row;
      if (fresh !== row) connection = deliveredConnection(agentConnection(key, fresh));
      if (connection === null) return null;
      if (connection.signedOut) return { connection, error: SIGNED_OUT, models: [] };
      const models = await connectionModels({ ...this.deps, lists: this.lists }, fresh);
      return { connection, models, error: null };
    } catch {
      return connection === null ? null : { connection, models: [], error: NO_LIST };
    }
  }

  async read(rows: ModelConnectionRow[], setup: ModelSetup): Promise<Account[]> {
    const order = new Map(routeConnections(setup).map((conn, i) => [conn.id, i]));
    const priority = (row: ModelConnectionRow): number => order.get(row.id) ?? order.size;
    const sorted = rows.sort((a, b) => priority(a) - priority(b));
    const accounts = await Promise.all(sorted.map((row) => this.account(row)));
    return accounts.filter((account) => account !== null);
  }
}

export function searchWorkers(accounts: Account[], input: unknown) {
  const args = isRecord(input) ? input : {};
  const query = typeof args.query === 'string' ? args.query.trim().slice(0, 300) : '';
  const offset = typeof args.offset === 'number' && Number.isSafeInteger(args.offset) && args.offset > 0 ? args.offset : 0;
  const { runtimes } = args;
  if (!Array.isArray(runtimes)) return results(accounts, query, offset, false);
  return results(accounts.filter(({ connection }) => runtimes.includes(runtimeOf(connection))), query, offset, true);
}

function unavailable(choice: string, reason: string | null): never {
  throw new GatewayError(400, 'invalid_request_error', `metro gateway: ${choice} cannot answer now. ${reason ?? NO_MODEL} No other model answered in its place.`);
}

const failureOf = ({ connection, error }: Account, runner: boolean): string | null => (connection.provider === 'gemini' && !runner ? GEMINI_AGY_ONLY : error);

export function workerRoutes(accounts: Account[], choice: string, runner = false): Route[] {
  const asked = prefixedModel(choice);
  const own = accounts.filter(({ connection }) => connection.provider === asked?.provider);
  const model = asked?.model ?? '';
  const routes = own.filter(({ connection, models }) => models.some((m) => m.id === model && visible(connection, m))).map(({ connection }) => ({ connection, model }));
  const ready = routes.filter((route) => missing(route, runner) === null);
  if (ready.some((route) => holdOf(route) === null)) return ready;
  const first = ready[0] ?? routes[0];
  if (first !== undefined) return unavailable(choice, blocked(first, runner));
  return unavailable(choice, own.map((account) => failureOf(account, runner)).find((reason) => reason !== null) ?? null);
}

export function workerStart(accounts: Account[], choice: string): WorkerStart {
  const routes = workerRoutes(accounts, choice, true);
  const route = routes.find((one) => holdOf(one) === null) ?? unavailable(choice, null);
  return { choice, connection: route.connection.id, model: route.model, runtime: runtimeOf(route.connection) };
}
