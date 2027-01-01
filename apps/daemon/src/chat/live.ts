import { chatName, clip, STEP_TEXT_MAX, thoughtOf, tokensOf, underOf, WORKER_ID_RE, type ChatPart, type ReplyState, type TurnEvent } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import type { ChatProcess } from './process.js';
import type { Delivery, Turn } from './turn.js';

const WORKERS_MAX = 50;
const CHATS_KEPT = 2_000;
const STEPS_MAX = 100_000;
const MODELS_MAX = 500;

export interface LiveWorker {
  id: string;
  worker?: string;
  steps?: number;
  now?: string;
  thought?: string;
  since?: number;
  tokens?: number;
  under?: Record<string, number>;
}

export interface LivePost {
  id: string;
  parts: ChatPart[];
  done: boolean;
  state: ReplyState | null;
  delivery: Delivery;
  since: number;
  tokens?: number;
}

export interface LiveModelUse {
  worker: string | null;
  parent: string | null;
  provider: string | null;
  model: string;
  calls: number;
  tokens: number;
  micros: number;
}

export interface LiveView {
  browser?: string;
  seq: number;
  alive: boolean;
  workers: LiveWorker[];
  post: LivePost | null;
  models?: LiveModelUse[];
}

interface LiveChat {
  browser?: string;
  seq: number;
  alive: boolean;
  workers: LiveWorker[];
  pooled: LiveWorker[];
  shells: number;
  models: LiveModelUse[];
  post: Turn | null;
  waiters: Set<() => void>;
}

const stepsOf = (raw: unknown): Pick<LiveWorker, 'steps'> => (typeof raw === 'number' && Number.isInteger(raw) && raw > 0 && raw <= STEPS_MAX ? { steps: raw } : {});

const workerIdOf = (raw: unknown): Pick<LiveWorker, 'worker'> => (typeof raw === 'string' && WORKER_ID_RE.test(raw) ? { worker: raw } : {});

const nowOf = (raw: unknown): Pick<LiveWorker, 'now'> => (typeof raw === 'string' && raw !== '' ? { now: clip(raw, STEP_TEXT_MAX) } : {});

function workerOf(raw: unknown): LiveWorker | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || raw.id === '') return null;
  return { id: chatName(raw.id), ...workerIdOf(raw.worker), ...stepsOf(raw.steps), ...nowOf(raw.now), ...thoughtOf(raw.thought), ...tokensOf(raw.tokens), ...underOf(raw.under) };
}

export const workersOf = (raw: unknown): LiveWorker[] =>
  Array.isArray(raw) ? raw.slice(0, WORKERS_MAX).map(workerOf).filter((worker): worker is LiveWorker => worker !== null) : [];

export const isWaiting = (part: ChatPart): boolean => part.type === 'approval' && part.state === 'waiting';

const postOf = (turn: Turn | null): LivePost | null => {
  if (turn === null) return null;
  const view = turn.view(Number.MAX_SAFE_INTEGER);
  const parts = (view.parts ?? []).filter((part) => turn.kind !== 'run' || isWaiting(part));
  if (turn.kind === 'run' && parts.length === 0) return null;
  return { id: turn.id, parts, done: view.done, state: view.state, delivery: view.delivery, since: turn.startedAt, ...tokensOf(view.tokens) };
};

export const showsLive = (turn: Turn, event: TurnEvent): boolean => turn.kind === 'post' || (turn.kind === 'run' && event.t === 'part' && event.part.type === 'approval');

function withUse(models: LiveModelUse[], use: LiveModelUse): LiveModelUse[] {
  const had = models.find((one) => one.worker === use.worker && one.provider === use.provider && one.model === use.model);
  if (had === undefined) return models.length >= MODELS_MAX ? models : [...models, use];
  return models.map((one) => (one === had ? { ...one, calls: one.calls + use.calls, tokens: one.tokens + use.tokens, micros: one.micros + use.micros } : one));
}

export type WorkersChanged = (chat: string, running: boolean) => void;

export class ChatLive {
  private readonly chats = new Map<string, LiveChat>();

  constructor(
    private readonly onWorkers?: WorkersChanged,
    private readonly clock: () => number = Date.now,
  ) {}

  view(chat: string): LiveView {
    const live = this.chats.get(chat);
    return live === undefined ? { seq: 0, alive: false, workers: [], post: null } : { seq: live.seq, alive: live.alive, workers: [...live.workers, ...live.pooled], post: postOf(live.post), ...(live.browser ? { browser: live.browser } : {}), ...(live.models.length === 0 ? {} : { models: live.models }) };
  }

  async watch(chat: string, after: number, waitMs: number): Promise<LiveView> {
    const live = this.of(chat);
    if (live.seq !== after) return this.view(chat);
    await new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        live.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(done, waitMs);
      live.waiters.add(done);
    });
    return this.view(chat);
  }

  browser(chat: string, id: string | null): void {
    const live = this.of(chat);
    if (id === null) delete live.browser;
    else live.browser = id;
    this.changed(chat);
  }

  alive(chat: string, alive: boolean): void {
    const live = this.of(chat);
    live.alive = alive;
    if (!alive) Object.assign(live, { workers: [], shells: 0 });
    this.changed(chat);
    this.onWorkers?.(chat, this.busy(chat));
  }

  workers(chat: string, workers: LiveWorker[]): void {
    const live = this.of(chat);
    const started = new Map(live.workers.map((worker) => [worker.id, worker.since]));
    const at = this.clock();
    live.workers = workers.map((worker) => ({ ...worker, since: started.get(worker.id) ?? at }));
    this.changed(chat);
    this.onWorkers?.(chat, this.busy(chat));
  }

  pooled(chat: string, workers: LiveWorker[]): void {
    this.of(chat).pooled = workers;
    this.changed(chat);
    this.onWorkers?.(chat, this.busy(chat));
  }

  spent(chat: string, use: LiveModelUse): void {
    const live = this.chats.get(chat);
    if (live === undefined) return;
    live.models = withUse(live.models, use);
    this.changed(chat);
  }

  shells(chat: string, count: unknown): void {
    this.of(chat).shells = typeof count === 'number' && Number.isInteger(count) && count > 0 ? count : 0;
    this.onWorkers?.(chat, this.busy(chat));
  }

  private busy(chat: string): boolean {
    const live = this.chats.get(chat);
    return this.holding(chat) || (live?.pooled.length ?? 0) > 0 || (live?.post ?? null)?.kind === 'post';
  }

  holding(chat: string): boolean {
    return this.working(chat) || (this.chats.get(chat)?.shells ?? 0) > 0;
  }

  working(chat: string): boolean {
    return (this.chats.get(chat)?.workers.length ?? 0) > 0;
  }

  post(chat: string, turn: Turn): void {
    this.of(chat).post = turn;
    this.changed(chat);
    this.onWorkers?.(chat, this.busy(chat));
  }

  settled(chat: string, turn: Turn): void {
    const live = this.chats.get(chat);
    if (live?.post === turn) live.post = null;
    this.changed(chat);
    this.onWorkers?.(chat, this.busy(chat));
  }

  drop(chat: string): void {
    const live = this.chats.get(chat);
    if (live === undefined) return;
    live.alive = false;
    live.workers = [];
    live.pooled = [];
    live.post = null;
    live.seq += 1;
    for (const wake of [...live.waiters]) wake();
    this.chats.delete(chat);
  }

  changed(chat: string): void {
    const live = this.chats.get(chat);
    if (live === undefined) return;
    live.seq += 1;
    for (const wake of [...live.waiters]) wake();
  }

  private of(chat: string): LiveChat {
    const known = this.chats.get(chat);
    if (known !== undefined) return known;
    if (this.chats.size >= CHATS_KEPT) {
      const quiet = [...this.chats].find(([, live]) => !live.alive && !live.browser && live.pooled.length === 0 && live.post === null && live.waiters.size === 0);
      if (quiet !== undefined) this.chats.delete(quiet[0]);
    }
    const made: LiveChat = { seq: 0, alive: false, workers: [], pooled: [], shells: 0, models: [], post: null, waiters: new Set() };
    this.chats.set(chat, made);
    return made;
  }
}

export function stopWorkersIn(proc: ChatProcess | undefined, live: ChatLive, worker: string | null): boolean {
  if (proc === undefined || !proc.open || !live.working(proc.chat)) return false;
  if (worker === null) {
    log.info({ chat: proc.tag }, 'chat: a person stopped the workers of this chat');
    proc.send({ t: 'stop-workers' });
    return true;
  }
  if (!live.view(proc.chat).workers.some((one) => one.id === worker)) return false;
  log.info({ chat: proc.tag }, 'chat: a person stopped one worker of this chat');
  proc.send({ t: 'stop-worker', id: worker });
  return true;
}
