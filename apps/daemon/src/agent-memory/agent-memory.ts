import { errMsg, log } from '@metro-labs/core/log';
import type { AgentKey } from '../connectors/agent-key.js';
import type { MetroApi } from '../connectors/metro-api.js';
import { MemoryApi } from './api.js';
import { MemoryMove } from './move.js';
import { removeOldCopy } from './old-copy.js';

const CARE_MS = 60_000;

export interface AgentMemoryDeps {
  owner: () => string | null;
  key: () => AgentKey | null;
  api: MetroApi;
  agents: string;
  claude: string;
  home: string;
  copyHome: string;
  copyUnused: () => Promise<boolean>;
  now?: () => number;
  onMoved?: () => void;
}

export class AgentMemory {
  private readonly move: MemoryMove;
  private copyChecked = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: AgentMemoryDeps) {
    const api = new MemoryApi({ owner: deps.owner, key: deps.key, api: deps.api });
    this.move = new MemoryMove({ agents: deps.agents, claude: deps.claude, home: deps.home, api, ...(deps.now === undefined ? {} : { now: deps.now }), ...(deps.onMoved === undefined ? {} : { onMoved: deps.onMoved }) });
  }

  moved(): boolean {
    return this.move.moved();
  }

  held(): boolean {
    return this.move.held();
  }

  project(): string | null {
    return this.move.project();
  }

  homeProject(): string {
    return this.move.home;
  }

  oldFolder(): string | null {
    return this.moved() ? this.move.folder() : null;
  }

  private async dropOldCopy(): Promise<void> {
    if (this.copyChecked || !(await this.deps.copyUnused())) return;
    this.copyChecked = true;
    removeOldCopy(this.deps.copyHome);
  }

  async care(): Promise<void> {
    await this.move.settle();
    await this.dropOldCopy();
  }

  start(everyMs = CARE_MS): void {
    if (this.timer !== null) return;
    const tick = (): void => {
      this.care().catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'agent-memory: the memory could not be looked after');
      });
    };
    tick();
    this.timer = setInterval(tick, everyMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}

let shared: AgentMemory | null = null;

export const agentMemory = (): AgentMemory | null => shared;

export function startAgentMemory(deps: AgentMemoryDeps, everyMs = CARE_MS): AgentMemory {
  shared?.stop();
  shared = new AgentMemory(deps);
  shared.start(everyMs);
  log.info({ moved: shared.moved() }, 'agent-memory: Metro sets the memory of this agent up on api.metro.box once the agent is enrolled');
  return shared;
}

export function stopAgentMemory(): void {
  shared?.stop();
  shared = null;
}
