import { WORKER_PREFIX, workerChoice } from '@metro-labs/core/worker-choice';
import type { WorkerStart } from '@metro-labs/core/worker-choice';
import type { FetchLike } from '@metro-labs/core/stations/oauth';
import type { Database } from '@metro-labs/connectors/db/database';
import { agentModelSetup } from '@metro-labs/connectors/db/model-delivery';
import { connectionsOf, orgModelStore } from '@metro-labs/connectors/db/models';
import { agentConnection, agentModelsOf } from '@metro-labs/connectors/model-agent';
import { refreshModelConnection, type ModelRefreshDeps } from '@metro-labs/connectors/model-refresh';
import { WorkerCatalog, workerRoutes, searchWorkers, workerStart } from './worker-catalog.js';
import { deliveredOf, refreshedConnection, setupOf } from '@metro-labs/inference/delivered';
import { connectionOf, prefixedModel, type Route, type Connection, type ModelSetup } from '@metro-labs/inference/model-config';
import { callerScope, type Caller } from './callers.js';

const SETUP_TTL_MS = 10_000;
const HELD_MAX = 5_000;

export interface SetupDeps {
  db: () => Database;
  key: Buffer;
  fetch: FetchLike;
  now: () => number;
  loaded?: (owner: string, connections: Connection[]) => void;
}

interface Held {
  at: number;
  setup: Promise<ModelSetup>;
}

const keyOf = (caller: Caller): string => (caller.agent === null ? `${caller.owner}\n` : callerScope(caller));

export class Setups {
  private readonly held = new Map<string, Held>();

  private readonly catalog: WorkerCatalog;

  constructor(private readonly deps: SetupDeps) {
    this.catalog = new WorkerCatalog(this.refreshDeps());
  }

  private async accounts(caller: Caller, setup: ModelSetup, provider?: string) {
    const rows = await connectionsOf(this.deps.db(), caller.owner, provider);
    const accounts = await this.catalog.read(rows, setup);
    this.deps.loaded?.(caller.owner, accounts.map((account) => account.connection));
    return accounts;
  }

  async search(caller: Caller, setup: ModelSetup, input: unknown) {
    return searchWorkers(await this.accounts(caller, setup), input);
  }

  private chosen(caller: Caller, setup: ModelSetup, choice: string) {
    const provider = workerChoice(WORKER_PREFIX + choice) === choice ? prefixedModel(choice)?.provider : undefined;
    return provider === undefined ? Promise.resolve([]) : this.accounts(caller, setup, provider);
  }

  async workers(caller: Caller, setup: ModelSetup, choice: string): Promise<Route[]> {
    return workerRoutes(await this.chosen(caller, setup, choice), choice);
  }

  async start(caller: Caller, setup: ModelSetup, choice: string): Promise<WorkerStart> {
    return workerStart(await this.chosen(caller, setup, choice), choice);
  }

  async lend(caller: Caller, setup: ModelSetup, id: string): Promise<ModelSetup> {
    if (connectionOf(setup, id) !== null) return setup;
    const rows = (await connectionsOf(this.deps.db(), caller.owner)).filter((row) => row.id === id);
    const lent = (await this.catalog.read(rows, setup)).map((account) => account.connection);
    this.deps.loaded?.(caller.owner, lent);
    return { ...setup, connections: [...setup.connections, ...lent] };
  }

  private refreshDeps(): ModelRefreshDeps {
    return { key: this.deps.key, store: orgModelStore(this.deps.db), fetch: this.deps.fetch, now: this.deps.now };
  }

  of(caller: Caller): Promise<ModelSetup> {
    const now = this.deps.now();
    const key = keyOf(caller);
    const seen = this.held.get(key);
    if (seen !== undefined && now - seen.at < SETUP_TTL_MS) return seen.setup;
    if (this.held.size >= HELD_MAX) this.held.clear();
    const setup = this.load(caller);
    this.held.set(key, { at: now, setup });
    setup.catch(() => {
      this.held.delete(key);
    });
    return setup;
  }

  private async load(caller: Caller): Promise<ModelSetup> {
    const models = await agentModelsOf(this.refreshDeps(), await agentModelSetup(this.deps.db(), caller), caller.owner);
    const setup = setupOf(deliveredOf({ ...models }));
    this.deps.loaded?.(caller.owner, setup.connections);
    return setup;
  }

  async refresh(caller: Caller, conn: Connection): Promise<Connection | null> {
    const row = await refreshModelConnection(this.refreshDeps(), caller.owner, conn.id, conn.revision);
    this.held.delete(keyOf(caller));
    return refreshedConnection({ ...agentConnection(this.deps.key, row) });
  }
}
