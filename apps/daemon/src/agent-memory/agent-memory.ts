import { dirname, join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import type { AgentKey } from '../connectors/agent-key.js';
import type { MetroApi } from '../connectors/metro-api.js';
import { MemoryApi, type WriterKind } from './api.js';
import { changeMemory, type Changed } from './changes.js';
import { MemoryCopy } from './copy.js';
import { CopyFolder } from './home.js';
import { MemoryMove } from './move.js';
import { claimRoutineLock, releaseRoutineLock, routineLockPath } from './routine-lock.js';
import type { ImportAnswer } from './state.js';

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
  backup: string;
  chatsRunning: () => number;
  spacingMs?: number;
  now?: () => number;
  onMoved?: () => void;
}

export class AgentMemory {
  readonly api: MemoryApi;
  readonly copy: MemoryCopy;
  readonly move: MemoryMove;
  private readonly lock: string;
  private locked = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: AgentMemoryDeps) {
    this.api = new MemoryApi({ owner: deps.owner, key: deps.key, api: deps.api, ...(deps.spacingMs === undefined ? {} : { spacingMs: deps.spacingMs }) });
    this.copy = new MemoryCopy({ api: this.api, folder: new CopyFolder(deps.memoryHome), agents: deps.agents, ...(deps.now === undefined ? {} : { now: deps.now }) });
    this.move = new MemoryMove({ agents: deps.agents, claude: deps.claude, home: deps.home, backup: deps.backup, api: this.api, copy: this.copy, ...(deps.now === undefined ? {} : { now: deps.now }), ...(deps.onMoved === undefined ? {} : { onMoved: deps.onMoved }) });
    this.lock = routineLockPath(deps.home);
  }

  moved(): boolean {
    return this.move.moved();
  }

  copyDir(): string | null {
    return this.moved() ? this.copy.root : null;
  }

  project(): string | null {
    return this.move.project();
  }

  oldFolder(): string | null {
    return this.moved() ? this.move.folder() : null;
  }

  imported(): ImportAnswer | null {
    return this.move.answer();
  }

  change(name: string, args: Record<string, unknown>, kind: WriterKind): Promise<Changed> {
    return changeMemory({ api: this.api, copy: this.copy, moved: () => this.moved() }, name, args, kind);
  }

  wanted(): boolean {
    return this.move.wanted();
  }

  async claim(): Promise<boolean> {
    if (this.deps.chatsRunning() > 0) return false;
    try {
      this.locked = await claimRoutineLock(this.lock);
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'agent-memory: the memory routine lock could not be taken');
      this.locked = false;
    }
    return this.locked;
  }

  async release(): Promise<void> {
    if (!this.locked) return;
    this.locked = false;
    try {
      await releaseRoutineLock(this.lock);
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'agent-memory: the memory routine lock could not be released');
    }
  }

  async run(): Promise<void> {
    await this.move.run();
  }

  async care(): Promise<void> {
    await this.copy.sync();
    await this.move.finish();
    await this.move.repair();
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

export const backupFolder = (agents: string): string => join(dirname(agents), 'memory-before-move');
