import type { ChatEffort, ChatReply } from '@metro-labs/core/chat';
import type { JobEnd } from '@metro-labs/core/chat-job';
import { workerNote, workerPrompt, workerReport, WORKER_RESUMED, WORKERS_PER_AGENT, WORKERS_PER_CHAT, type WorkerEnd } from '@metro-labs/core/chat-workers';
import { putNewest } from '@metro-labs/core/bounded';
import { newId } from '@metro-labs/core/ids';
import { errMsg, log } from '@metro-labs/core/log';
import type { RunnerRuntime, RuntimeSetup } from '@metro-labs/core/runner-link';
import type { WorkerStart } from '@metro-labs/core/worker-choice';
import { ApiError } from '@metro-labs/http/api-error';
import { turnAsker } from './askers.js';
import type { LiveWorker } from './live.js';
import type { ChatChild } from './process.js';
import type { TurnInput } from './queue.js';
import { METRO, WorkerRun, type RunHooks } from './worker-run.js';
import { WorkerStore, type PoolWorker } from './worker-store.js';

type Choice = Pick<PoolWorker, 'effort' | 'model'>;

const CHATS_KEPT = 2_000;
const TRAIL_MAX = 60;
const CUTS_MAX = 3;
const TOLD_MAX = 10;
const TELL_AGAIN_MS = 30_000;
const SHOW_MS = 1_000;
const SAVE_MS = 10_000;
const FULL_CHAT = `This chat already has ${String(WORKERS_PER_CHAT)} workers running. Wait for one of them to finish.`;
const FULL_AGENT = `You already have ${String(WORKERS_PER_AGENT)} workers running in all your chats. Wait for one of them to finish.`;
const CUT_TOO_OFTEN = 'It was cut several times by restarts of this server, so Metro stopped starting it again.';

export interface WorkerSaved {
  chat: string;
  worker: string;
  title: string;
  task: string;
  choice: string;
  startedAt: number;
  reply: ChatReply;
  running: boolean;
}

export interface WorkerPoolDeps extends Pick<RunHooks, 'signal' | 'asked' | 'now' | 'graceMs' | 'maxMs'> {
  file: string | null;
  spawn: (runtime: RuntimeSetup) => ChatChild;
  effort: () => ChatEffort | null;
  show: (chat: string, workers: LiveWorker[]) => void;
  report: (input: TurnInput) => Promise<void>;
  save: (saved: WorkerSaved) => Promise<void>;
  againMs?: number;
}

export interface WorkerAsk {
  chat: string;
  author: string;
  after: string;
  title: string;
  task: string;
  start: WorkerStart & { runtime: RunnerRuntime };
}

export const runsInRunner = (start: WorkerStart): start is WorkerStart & { runtime: RunnerRuntime } => start.runtime !== 'claude';

const endOf = (reply: ChatReply): WorkerEnd => (reply.state === 'error' ? 'failed' : reply.state);

const cutReply = (parts: ChatReply['parts'], error: string): ChatReply => ({ parts, state: 'error', error });

function noteInput(worker: PoolWorker, id: string): TurnInput {
  const note = workerNote({ id: worker.id, title: worker.title, choice: worker.start.choice, end: worker.end ?? 'failed', report: worker.report });
  return { id, chat: worker.chat, author: worker.author, from: METRO, prompt: '', effort: worker.effort, model: worker.model, goOn: { note, open: [], after: worker.after, answers: [], covers: [], post: true } };
}

export class WorkerPool {
  private readonly store: WorkerStore;
  private readonly runs = new Map<string, WorkerRun>();
  private readonly telling = new Map<string, string>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly choices = new Map<string, Choice>();
  private readonly trails = new Map<string, string[]>();
  private closed = false;

  constructor(private readonly deps: WorkerPoolDeps) {
    this.store = new WorkerStore(deps.file);
  }

  start(ask: WorkerAsk): string {
    if (this.of(ask.chat).length >= WORKERS_PER_CHAT) throw new ApiError(FULL_CHAT, 429);
    if (this.runs.size >= WORKERS_PER_AGENT) throw new ApiError(FULL_AGENT, 429);
    const worker: PoolWorker = { ...ask, id: newId(), effort: this.choices.get(ask.chat)?.effort ?? null, model: this.choices.get(ask.chat)?.model ?? null, session: null, end: null, report: '', startedAt: this.deps.now(), cuts: 0, told: 0 };
    this.launch(worker, workerPrompt(ask.title, ask.task));
    log.info({ chat: ask.chat, worker: worker.id, runtime: ask.start.runtime, running: this.runs.size }, 'chat: a worker started');
    return worker.id;
  }

  readonly restore = (): void => {
    for (const worker of this.store.all()) {
      if (worker.end === null) this.resume(worker);
      else this.tell(worker.id);
    }
  };

  readonly follow = ({ chat, id, effort = null, model = null }: TurnInput): void => {
    putNewest(this.choices, chat, { effort, model }, CHATS_KEPT);
    const workers = this.store.all().filter((worker) => worker.chat === chat);
    const trail = [...(this.trails.get(chat) ?? []), ...workers.map((worker) => worker.after)].filter((one) => one !== id);
    putNewest(this.trails, chat, [...new Set([...trail, id])].slice(-TRAIL_MAX), CHATS_KEPT);
    for (const worker of workers) this.store.put({ ...worker, after: id, effort, model });
  };

  readonly withdrawn = (chat: string, id: string): string | undefined => {
    const trail = (this.trails.get(chat) ?? []).filter((one) => one !== id);
    putNewest(this.trails, chat, trail, CHATS_KEPT);
    const after = trail.at(-1);
    if (after !== undefined) for (const worker of this.store.all()) if (worker.chat === chat && worker.after === id) this.store.put({ ...worker, after });
    return after;
  };

  readonly stop = (chat: string, worker: string | null): boolean => {
    const runs = this.of(chat).filter((run) => worker === null || run.worker.id === worker);
    for (const run of runs) run.stop();
    return runs.length > 0;
  };

  stopQuietly(chat: string, worker: string): boolean {
    const run = this.of(chat).find((one) => one.worker.id === worker);
    if (run === undefined) return false;
    this.store.drop(worker);
    run.stop();
    return true;
  }

  readonly forget = (chat: string): void => {
    for (const { id } of this.store.all().filter((worker) => worker.chat === chat)) {
      this.unwait(id);
      this.store.drop(id);
      this.runs.get(id)?.stop();
    }
  };

  readonly reported = (turn: string, cut: boolean): void => {
    const id = this.telling.get(turn);
    if (id === undefined) return;
    this.telling.delete(turn);
    if (cut) this.tellLater(id);
    else this.store.drop(id);
  };

  readonly jobEnded = (stream: string, job: JobEnd): void => { this.withStream(stream)?.job(job); };
  readonly askersOfStream = (stream: string): string[] => turnAsker(this.withStream(stream)?.proc);
  readonly parentOf = (worker: string): string | null => this.runs.get(worker)?.worker.chat ?? null;
  readonly askersOf = (worker: string): string[] => {
    const author = this.runs.get(worker)?.worker.author;
    return author === undefined ? [] : [author];
  };
  readonly count = (): number => this.runs.size;

  close(forget: boolean): void {
    this.closed = true;
    for (const id of [...this.timers.keys()]) this.unwait(id);
    if (forget) for (const { id } of this.store.all()) this.store.drop(id);
    for (const run of this.runs.values()) run.proc.end();
  }

  private of(chat: string): WorkerRun[] {
    return [...this.runs.values()].filter((run) => run.worker.chat === chat);
  }

  private withStream(stream: string): WorkerRun | undefined {
    return [...this.runs.values()].find((run) => run.proc.stream === stream && run.proc.open);
  }

  private launch(worker: PoolWorker, prompt: string): void {
    const { runtime, connection, model } = worker.start;
    if (runtime === 'claude') throw new ApiError('This model does not run as a Metro worker yet.', 409);
    const effort = this.deps.effort();
    const child = this.deps.spawn({ name: runtime, pick: { connection, model }, ...(effort === null ? {} : { effort }) });
    this.store.put(worker);
    const run = new WorkerRun(worker, child, {
      signal: this.deps.signal, now: this.deps.now, ...(this.deps.asked === undefined ? {} : { asked: this.deps.asked }),
      ...(this.deps.graceMs === undefined ? {} : { graceMs: this.deps.graceMs }), ...(this.deps.maxMs === undefined ? {} : { maxMs: this.deps.maxMs }),
      session: (from, id) => { this.keep(from, { session: id }); },
      changed: (from) => { this.changed(from); },
      over: (from, reply) => { this.ended(from, reply); },
      cut: (from) => { this.cut(from); },
    });
    this.runs.set(worker.id, run);
    run.begin(prompt, effort);
    this.show(worker.chat);
    this.save(run, true);
  }

  private keep({ worker }: WorkerRun, change: Partial<PoolWorker>): PoolWorker | undefined {
    const kept = this.store.get(worker.id);
    if (kept === undefined) return undefined;
    const next = { ...kept, ...change };
    this.store.put(next);
    return next;
  }

  private changed(run: WorkerRun): void {
    this.once(`show ${run.worker.chat}`, SHOW_MS, () => { this.show(run.worker.chat); });
    this.once(`save ${run.worker.id}`, SAVE_MS, () => { this.save(run, true); });
  }

  private show(chat: string): void {
    this.deps.show(chat, this.of(chat).map((run) => run.live()));
  }

  private save(run: WorkerRun, running: boolean, reply: ChatReply = run.turn.reply()): void {
    const { id, chat, title, task, start, startedAt } = run.worker;
    this.deps.save({ chat, worker: id, title, task, choice: start.choice, startedAt, reply, running }).catch((err: unknown) => {
      log.warn({ err: errMsg(err), chat, worker: id }, "chat: a worker's steps could not be saved on metro.box");
    });
  }

  private left(run: WorkerRun): void {
    this.runs.delete(run.worker.id);
    this.unwait(`save ${run.worker.id}`);
    this.show(run.worker.chat);
  }

  private ended(run: WorkerRun, reply: ChatReply): void {
    if (this.closed && reply.state !== 'done') return;
    this.left(run);
    this.save(run, false, reply);
    const report = [workerReport(reply.parts), reply.error ?? ''].filter((text) => text !== '').join('\n\n');
    const kept = this.keep(run, { end: endOf(reply), report });
    log.info({ chat: run.worker.chat, worker: run.worker.id, state: reply.state, told: kept !== undefined }, 'chat: a worker ended');
    if (kept !== undefined) this.tell(kept.id);
  }

  private cut(run: WorkerRun): void {
    if (this.closed) return;
    this.left(run);
    const kept = this.store.get(run.worker.id);
    if (kept === undefined) return;
    if (kept.cuts < CUTS_MAX) {
      this.once(`resume ${kept.id}`, this.deps.againMs ?? TELL_AGAIN_MS, () => { this.resume(kept); });
      return;
    }
    this.save(run, false, cutReply(run.turn.reply().parts, CUT_TOO_OFTEN));
    this.store.put({ ...kept, end: 'failed', report: [workerReport(run.turn.reply().parts), CUT_TOO_OFTEN].filter((text) => text !== '').join('\n\n') });
    this.tell(kept.id);
  }

  private resume(worker: PoolWorker): void {
    const next = { ...worker, after: this.store.get(worker.id)?.after ?? worker.after, cuts: worker.cuts + 1 };
    if (next.cuts > CUTS_MAX) {
      this.store.put({ ...next, end: 'failed', report: CUT_TOO_OFTEN });
      this.tell(worker.id);
      return;
    }
    const prompt = worker.session === null ? workerPrompt(worker.title, worker.task) : WORKER_RESUMED;
    try {
      this.launch(next, prompt);
      log.info({ chat: worker.chat, worker: worker.id, cuts: next.cuts }, 'chat: a worker that was cut goes on');
    } catch (err) {
      log.warn({ err: errMsg(err), chat: worker.chat, worker: worker.id }, 'chat: a worker that was cut could not start again yet');
      this.store.put(next);
      this.once(`resume ${worker.id}`, this.deps.againMs ?? TELL_AGAIN_MS, () => { this.resume(next); });
    }
  }

  private tell(id: string): void {
    const worker = this.store.get(id);
    if (worker === undefined || this.closed) return;
    if (worker.told >= TOLD_MAX) {
      log.warn({ chat: worker.chat, worker: id }, 'chat: the report of a worker could not be given to its chat, so Metro stops trying');
      this.store.drop(id);
      return;
    }
    this.store.put({ ...worker, told: worker.told + 1 });
    const turn = newId();
    this.telling.set(turn, id);
    this.deps.report(noteInput(worker, turn)).catch((err: unknown) => {
      log.info({ err: errMsg(err), chat: worker.chat, worker: id }, 'chat: the report of a worker cannot be given to its chat yet, so Metro tries again soon');
      this.telling.delete(turn);
      this.tellLater(id);
    });
  }

  private tellLater(id: string): void {
    if (!this.closed) this.once(`tell ${id}`, this.deps.againMs ?? TELL_AGAIN_MS, () => { this.tell(id); });
  }

  private once(key: string, ms: number, step: () => void): void {
    if (this.timers.has(key) || this.closed) return;
    this.timers.set(key, setTimeout(() => {
      this.timers.delete(key);
      step();
    }, ms));
  }

  private unwait(id: string): void {
    for (const key of [...this.timers.keys()]) {
      if (key !== id && !key.endsWith(` ${id}`)) continue;
      clearTimeout(this.timers.get(key));
      this.timers.delete(key);
    }
  }
}
