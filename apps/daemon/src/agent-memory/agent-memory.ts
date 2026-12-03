import { errMsg, log } from '@metro-labs/core/log';
import type { AgentKey } from '../connectors/agent-key.js';
import type { MetroApi } from '../connectors/metro-api.js';
import { MemoryApi, type WriterKind } from './api.js';
import { changeMemory, type Changed } from './changes.js';
import { MemoryCopy } from './copy.js';
import { CopyFolder } from './home.js';
import { MemoryMove } from './move.js';

const CARE_MS = 60_000;
const MEMORY_COPY_ENV = 'METRO_MEMORY_COPY';

export interface AgentMemoryDeps {
  owner: () => string | null;
  key: () => AgentKey | null;
  api: MetroApi;
  agents: string;
  claude: string;
  home: string;
  memoryHome: string;
  spacingMs?: number;
  now?: () => number;
  onMoved?: () => void;
}

export class AgentMemory {
  readonly api: MemoryApi;
  readonly copy: MemoryCopy;
  readonly move: MemoryMove;
  private readonly folder: CopyFolder;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(deps: AgentMemoryDeps) {
    this.api = new MemoryApi({ owner: deps.owner, key: deps.key, api: deps.api, ...(deps.spacingMs === undefined ? {} : { spacingMs: deps.spacingMs }) });
    this.folder = new CopyFolder(deps.memoryHome);
    this.copy = new MemoryCopy({ api: this.api, folder: this.folder, agents: deps.agents });
    this.move = new MemoryMove({ agents: deps.agents, claude: deps.claude, home: deps.home, api: this.api, copy: this.copy, ...(deps.now === undefined ? {} : { now: deps.now }), ...(deps.onMoved === undefined ? {} : { onMoved: deps.onMoved }) });
  }

  moved(): boolean {
    return this.move.moved();
  }

  held(): boolean {
    return this.move.held();
  }

  copyDir(): string | null {
    return this.moved() ? this.copy.root : null;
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

  change(name: string, args: Record<string, unknown>, kind: WriterKind): Promise<Changed> {
    return changeMemory({ api: this.api, copy: this.copy, moved: () => this.moved(), held: () => this.held() }, name, args, kind);
  }

  async care(): Promise<void> {
    await this.copy.sync();
    await this.move.settle();
  }

  private prepare(): void {
    try {
      this.folder.prepare();
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'agent-memory: the memory copy folder could not be made');
    }
  }

  start(everyMs = CARE_MS): void {
    if (this.timer !== null) return;
    this.prepare();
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
    this.copy.stop();
  }
}

let shared: AgentMemory | null = null;

export const agentMemory = (): AgentMemory | null => shared;

export const memoryCopyEnv = (): Record<string, string> => ({ [MEMORY_COPY_ENV]: shared?.copyDir() ?? '' });

export function startAgentMemory(deps: AgentMemoryDeps, everyMs = CARE_MS): AgentMemory {
  shared?.stop();
  shared = new AgentMemory(deps);
  shared.start(everyMs);
  log.info({ moved: shared.moved() }, 'agent-memory: the agent memory follows api.metro.box once the agent is enrolled');
  return shared;
}

export function stopAgentMemory(): void {
  shared?.stop();
  shared = null;
}
