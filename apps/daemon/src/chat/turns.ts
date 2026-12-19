import { chatPartOf, turnEventOf } from '@metro-labs/core/chat';
import { jobLine, type JobEnd } from '@metro-labs/core/chat-job';
import type { ChatDecision } from '@metro-labs/core/chat-question';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { deliverReply, inOrder } from './delivery.js';
import { applyShare } from './share-line.js';
import { ChatLive, stopWorkersIn, workersOf, type LiveView } from './live.js';
import { ChatPosts } from './posts.js';
import { fieldLine, isFieldLine } from './tags.js';
import { answerIn, noteAsked, workingFor } from './askers.js';
import { KeptChats } from './kept.js';
import { parsedLine } from './lines.js';
import { ChatProcess, pidsOf, type ChatSide } from './process.js';
import { ChatQueues, turnLine, type TurnInput } from './queue.js';
import type { ChatRunnerDeps } from './runner-deps.js';
import { Turn, type TurnView } from './turn.js';

export type { ChatPids, ChatSignal } from './process.js';
export type { ChatRunnerDeps } from './runner-deps.js';

export const RUNNING_MAX = 3;
export const LIVE_MAX = 5;
const KEEP_MS = 10 * 60_000;
const TURN_MAX_MS = 2 * 60 * 60_000;
const LIVE_MAX_MS = 8 * 60 * 60_000;
const GRACE_MS = 15_000;
const START_FAILED = 'The agent could not start this reply.';
const ENDED_EARLY = 'The agent stopped before it finished this reply.';
const NO_REPLY = 'The agent has no reply in progress for this message.';
const BUSY = `The agent is already answering ${String(RUNNING_MAX)} chats. Try again in a moment.`;
const LIVE_FULL = `The agent already keeps ${String(LIVE_MAX)} chats open while their workers run. Stop the workers in one of them, or try again when they finish.`;
const LIVE_NOTE = 'Metro closed this chat session after 8 hours, the most it stays open, and stopped the workers that were still running. Their work is not finished.';

export type ChatTurnView = TurnView & { queued: string[] };

export class ChatTurns {
  private readonly turns = new Map<string, Turn>();
  private readonly procs = new Map<string, ChatProcess>();
  private readonly caps = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly queues = new ChatQueues();
  private readonly live: ChatLive;
  private readonly posts: ChatPosts;
  private readonly kept: KeptChats;
  private saving = 0;
  private readonly saves = new Map<string, Promise<void>>();

  constructor(private readonly deps: ChatRunnerDeps) {
    this.posts = new ChatPosts(deps);
    this.live = new ChatLive(deps.workers, deps.now);
    this.kept = new KeptChats(deps, { quiet: (proc) => proc.turns.size === 0 && !this.live.working(proc.chat) && !this.jobsLive(proc), untaken: (proc, turn) => { this.left(proc, turn, START_FAILED); }, ageMax: (deps.liveMaxMs ?? LIVE_MAX_MS) - (deps.turnMaxMs ?? TURN_MAX_MS) });
  }

  private get grace(): number {
    return this.deps.graceMs ?? GRACE_MS;
  }

  readonly runningCount = (): number => [...this.procs.values()].filter((proc) => proc.busy).length;

  readonly liveCount = (): number => this.procs.size;

  readonly liveChats = (): string[] => [...this.procs.keys()];

  readonly workingCount = (): number => [...this.procs.values()].filter((proc) => this.live.working(proc.chat)).length;

  async closeAll(note: string, waitMs: number): Promise<void> {
    for (const proc of this.procs.values()) proc.end(note);
    const until = Date.now() + waitMs;
    while ((this.procs.size > 0 || this.saving > 0) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
    if (this.saving > 0 || this.procs.size > 0) log.warn({ unsaved: this.saving, sessions: this.procs.size }, 'chat: Metro stops before metro.box took every reply and note of its chats, so those are lost');
  }

  find(id: string): Turn | undefined {
    this.sweep();
    return this.turns.get(id);
  }

  chatOf(id: string): string | null {
    return this.find(id)?.chat ?? this.queues.chatOf(id);
  }

  start(input: TurnInput): { queued: boolean } {
    this.sweep();
    const known = this.turns.get(input.id);
    if (known?.chat === input.chat) {
      if (known.done) this.again(known);
      return { queued: false };
    }
    if (this.queues.chatOf(input.id) === input.chat) return { queued: true };
    const proc = this.procs.get(input.chat);
    this.kept.endIfUnfit(proc, input);
    if (this.queues.waiting(input.chat) || (proc !== undefined && !proc.open)) return this.enqueue(input);
    return proc === undefined ? this.admit(input) : this.join(proc, input);
  }

  private join(proc: ChatProcess, input: TurnInput): { queued: boolean } {
    if (!proc.busy && this.runningCount() >= RUNNING_MAX) return this.enqueue(input);
    const queued = proc.busy;
    this.hand(proc, input);
    return { queued };
  }

  private admit(input: TurnInput): { queued: boolean } {
    if (this.runningCount() >= RUNNING_MAX) throw new ApiError(BUSY, 429);
    if (!this.kept.room(this.procs.values(), LIVE_MAX, this.sideOf(input))) throw new ApiError(LIVE_FULL, 429);
    this.launch(input);
    return { queued: false };
  }

  async watch(id: string, after: number, waitMs: number): Promise<ChatTurnView> {
    const turn = this.find(id);
    if (turn !== undefined) {
      await turn.changed(after, waitMs);
      return this.viewOf(turn, after);
    }
    const chat = this.queues.chatOf(id);
    if (chat === null) throw new ApiError(NO_REPLY, 404);
    await this.queues.changed(chat, waitMs);
    const started = this.find(id);
    if (started !== undefined) return this.viewOf(started, after);
    if (this.queues.chatOf(id) === null) throw new ApiError(NO_REPLY, 404);
    return { seq: 0, delivery: 'pending', events: [], parts: null, done: false, state: null, error: null, answers: [], queued: this.queues.ids(chat) };
  }

  watchLive(chat: string, after: number, waitMs: number): Promise<LiveView> {
    return this.live.watch(chat, after, waitMs);
  }

  stop(id: string): boolean {
    const turn = this.find(id);
    const chat = turn?.chat ?? this.queues.chatOf(id);
    if (chat === null || turn?.done === true) return false;
    const proc = this.procs.get(chat);
    const current = proc?.current;
    this.dropStopped(chat, current);
    if (current !== undefined) proc?.halt(current);
    return true;
  }

  stopWorkers(chat: string, worker: string | null = null): boolean {
    return stopWorkersIn(this.procs.get(chat), this.live, worker);
  }

  answer(id: string, approval: string, decision: ChatDecision, user: string): boolean {
    const turn = this.find(id);
    return turn !== undefined && this.answerLive(turn.chat, approval, decision, user);
  }

  answerLive(chat: string, approval: string, decision: ChatDecision, user: string): boolean {
    return answerIn(this.procs.get(chat), approval, decision, user);
  }

  readonly askersOf = (chat: string): string[] => workingFor(this.procs.get(chat));

  readonly jobEnded = (stream: string, job: JobEnd): void => {
    [...this.procs.values()].find((proc) => proc.stream === stream && proc.open)?.send(jobLine(job));
  };

  private jobsLive(proc: ChatProcess): boolean {
    return (this.deps.liveJobs?.(proc.stream) ?? 0) > 0;
  }

  private viewOf(turn: Turn, after: number): ChatTurnView {
    return { ...turn.view(after), queued: this.queues.ids(turn.chat) };
  }

  private enqueue(input: TurnInput): { queued: boolean } {
    this.queues.add(input);
    this.procs.get(input.chat)?.current?.nudge();
    log.info({ chat: input.chat, turn: input.id, waiting: this.queues.ids(input.chat).length }, 'chat: a message waits for a free place to be answered');
    return { queued: true };
  }

  private track(proc: ChatProcess, input: TurnInput): Turn {
    const turn = new Turn(input.id, input.chat, this.deps.now(), [input.id]);
    this.turns.set(input.id, turn);
    proc.turns.set(input.id, turn);
    proc.wrote(input.id, input.author, input.from.guest === true);
    this.kept.handed(proc, input);
    this.caps.set(input.id, setTimeout(() => { proc.halt(turn); }, this.deps.turnMaxMs ?? TURN_MAX_MS));
    return turn;
  }

  private hand(proc: ChatProcess, input: TurnInput): void {
    this.track(proc, input);
    proc.send(turnLine(input));
    log.info({ chat: input.chat, turn: input.id }, 'chat: a message went to the agent session of its chat');
  }

  ready(chat: string): Promise<void> {
    return this.deps.sessions.load(chat);
  }

  private sideOf(input: TurnInput | undefined): ChatSide {
    return input !== undefined && this.deps.runner?.takes(input) === true ? 'runner' : 'box';
  }

  private launch(input: TurnInput, more: readonly TurnInput[] = []): void {
    const resume = this.deps.sessions.resumeOf(input.chat);
    const side = this.sideOf(input);
    const proc = new ChatProcess(input.chat, side === 'runner' && this.deps.runner !== undefined ? this.deps.runner.spawn() : this.deps.spawn(), {
      line: (from, text) => { this.line(from, text); },
      gone: (from) => { this.gone(from); },
      failed: (from) => { this.gone(from, START_FAILED); },
      signal: this.deps.signal,
    }, this.grace, side);
    this.procs.set(input.chat, proc);
    this.live.alive(input.chat, true);
    this.track(proc, input);
    proc.send({ ...turnLine(input, resume), stream: proc.stream });
    for (const next of more) this.hand(proc, next);
    proc.later(this.deps.liveMaxMs ?? LIVE_MAX_MS, () => { proc.end(LIVE_NOTE); });
    log.info({ chat: input.chat, turn: input.id, live: this.procs.size, running: this.runningCount() }, 'chat: an agent session started for a chat');
  }

  private pump(): void {
    for (const chat of this.queues.chats()) {
      const proc = this.procs.get(chat);
      if (proc !== undefined) {
        if (proc.open && (proc.busy || this.runningCount() < RUNNING_MAX)) for (const input of this.queues.take(chat)) this.hand(proc, input);
      } else if (this.runningCount() < RUNNING_MAX && this.kept.room(this.procs.values(), LIVE_MAX, this.sideOf(this.queues.first(chat)))) this.drain(chat);
    }
  }

  private drain(chat: string): void {
    const [first, ...more] = this.queues.take(chat);
    if (first === undefined) return;
    try {
      this.launch(first, more);
    } catch (err) {
      log.warn({ err: errMsg(err), chat, messages: more.length + 1 }, 'chat: the messages waiting in this chat could not start, so they stay unanswered');
    }
  }

  private dropStopped(chat: string, running: Turn | undefined): void {
    const dropped = this.queues.take(chat);
    if (dropped.length === 0) return;
    log.info({ chat, dropped: dropped.length }, 'chat: a stop dropped the messages waiting in this chat, and the stopped reply answers them');
    if (running !== undefined && !running.done) {
      running.cover(dropped.map((input) => input.id));
      for (const input of dropped) this.turns.set(input.id, running);
      return;
    }
    const last = dropped.at(-1);
    if (last === undefined) return;
    const stopped = new Turn(last.id, chat, this.deps.now(), dropped.map((input) => input.id));
    stopped.finish('stopped', null, this.deps.now());
    for (const input of dropped) this.turns.set(input.id, stopped);
    this.deliverLogged(stopped);
  }

  private again(turn: Turn): void {
    log.info({ chat: turn.chat, turn: turn.id, delivery: turn.delivery }, 'chat: this message was already answered here, so it is not run again');
    if (turn.delivery !== 'failed') return;
    turn.redelivering();
    this.deliverLogged(turn);
  }

  private line(proc: ChatProcess, text: string): void {
    const value = parsedLine(proc.chat, text);
    if (!isRecord(value)) return;
    if (value.t === 'pid') proc.pids = pidsOf(value) ?? proc.pids;
    else if (value.t === 'session' && typeof value.id === 'string') this.deps.sessions.keep(proc.chat, value.id);
    else if (value.t === 'took') this.kept.took(proc, value.r);
    else if (value.t === 'call' || value.t === 'ask') noteAsked(proc, value, this.deps.asked);
    else if (isFieldLine(value)) fieldLine(proc, value, this.deps);
    else proc.queued(() => this.apply(proc, value));
  }

  private async apply(proc: ChatProcess, value: Record<string, unknown>): Promise<void> {
    if (value.t === 'share') await this.share(proc, value);
    else if (value.t === 'post') this.openPost(proc, value.r);
    else if (value.t === 'workers') this.live.workers(proc.chat, workersOf(value.workers));
    else if (value.t === 'revise') this.revise(proc, value);
    else if (value.t === 'idle') this.idle(proc);
    else this.event(proc, value);
  }

  private turnOf(proc: ChatProcess, r: unknown): Turn | undefined {
    return typeof r === 'string' ? proc.turns.get(r) : proc.current;
  }

  private openPost(proc: ChatProcess, r: unknown): void {
    if (typeof r !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(r) || proc.turns.has(r) || this.turns.has(r)) return;
    const post = new Turn(r, proc.chat, this.deps.now(), [], 'post', proc.lastAsked);
    proc.turns.set(r, post);
    this.turns.set(r, post);
    this.live.post(proc.chat, post);
    log.info({ chat: proc.chat, post: r }, 'chat: the agent posts a message by itself');
  }

  private event(proc: ChatProcess, value: Record<string, unknown>): void {
    const event = turnEventOf(value);
    const turn = this.turnOf(proc, value.r);
    if (event === null || turn === undefined || turn.done) return;
    turn.apply(event, this.deps.now());
    if (turn.kind === 'post') this.live.changed(proc.chat);
    if (turn.done) this.ended(proc, turn);
  }

  private revise(proc: ChatProcess, value: Record<string, unknown>): void {
    const turn = typeof value.r === 'string' ? proc.revisable.get(value.r) : undefined;
    const part = chatPartOf(value.part);
    if (turn === undefined || part?.type !== 'tool' || typeof value.n !== 'number' || !turn.revise(value.n, part)) return;
    if (!turn.waitsOnWorkers) proc.revisable.delete(turn.id);
    log.info({ chat: proc.chat, turn: turn.id }, 'chat: a worker ended, so the reply that started it is saved again with its result');
    turn.redelivering();
    this.deliverLogged(turn);
  }

  private ended(proc: ChatProcess, turn: Turn): void {
    proc.turns.delete(turn.id);
    if (turn.waitsOnWorkers) proc.revisable.set(turn.id, turn);
    this.clearCap(turn.id);
    if (proc.stopping === turn.id) proc.stopping = null;
    log.info({ chat: turn.chat, turn: turn.id, kind: turn.kind, state: turn.reply().state }, 'chat: a reply ended');
    this.deliverLogged(turn);
    this.pump();
  }

  private idle(proc: ChatProcess): void {
    if (proc.turns.size > 0 || !proc.open || this.jobsLive(proc) || this.kept.keep(proc)) return;
    log.info({ chat: proc.chat }, 'chat: nothing runs in this chat any more, so its agent session ends');
    proc.end();
  }

  private left(proc: ChatProcess, turn: Turn, failure: string): void {
    proc.turns.delete(turn.id);
    this.clearCap(turn.id);
    if (turn.kind === 'post' && turn.empty) {
      this.turns.delete(turn.id);
      this.live.settled(proc.chat, turn);
      return;
    }
    const stopped = proc.stopping === turn.id || proc.ending || turn.kind === 'post';
    if (!stopped) log.warn({ chat: proc.chat, turn: turn.id, said: proc.said }, 'chat: the agent session ended before this reply');
    turn.finish(stopped ? 'stopped' : 'error', stopped ? null : failure, this.deps.now());
    this.deliverLogged(turn);
  }

  private gone(proc: ChatProcess, failure = ENDED_EARLY): void {
    for (const turn of [...proc.turns.values()]) this.left(proc, turn, failure);
    this.kept.gone(proc);
    if (this.procs.get(proc.chat) === proc) this.procs.delete(proc.chat);
    this.live.alive(proc.chat, false);
    log.info({ chat: proc.chat, live: this.procs.size }, 'chat: an agent session ended');
    this.pump();
  }

  private clearCap(id: string): void {
    const timer = this.caps.get(id);
    if (timer !== undefined) clearTimeout(timer);
    this.caps.delete(id);
  }

  private async share(proc: ChatProcess, value: Record<string, unknown>): Promise<void> {
    const turn = this.turnOf(proc, value.r);
    if (turn !== undefined) await applyShare(turn, value, this.deps.share, this.deps.now);
  }

  private deliverLogged(turn: Turn): void {
    this.saving += 1;
    inOrder(this.saves, turn.id, () => deliverReply(turn, this.deps)
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err), turn: turn.id }, 'chat: the reply could not be saved');
        turn.delivered(false, this.deps.now());
        return { gone: false, limited: false };
      })
      .then(({ gone, limited }) => {
        this.saving -= 1;
        if (turn.kind === 'post') this.live.settled(turn.chat, turn);
        if (limited && turn.kind === 'post') this.posts.hold({ chat: turn.chat, id: turn.id, after: turn.after, reply: turn.reply() });
        if (gone) this.dropGone(turn.chat);
        this.pump();
      }));
  }

  private dropGone(chat: string): void {
    const dropped = this.queues.take(chat).length;
    const proc = this.procs.get(chat);
    log.warn({ chat, dropped, session: proc !== undefined }, 'chat: metro.box refused a reply because this chat is gone or closed to this agent, so what waits in it is dropped and its session ends');
    proc?.end();
  }

  private sweep(): void {
    const cutoff = this.deps.now() - KEEP_MS;
    for (const [id, turn] of this.turns) if (turn.done && turn.settledAt !== null && turn.settledAt < cutoff) this.turns.delete(id);
  }
}
