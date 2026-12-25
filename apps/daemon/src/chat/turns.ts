import { chatPartOf, turnEventOf } from '@metro-labs/core/chat';
import { jobLine, type JobEnd } from '@metro-labs/core/chat-job';
import type { ChatDecision, ChatQuestion } from '@metro-labs/core/chat-question';
import { approvalId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { deliverReply, inOrder } from './delivery.js';
import { applyShare, shareCopyOf } from './share-line.js';
import { ChatLive, stopWorkersIn, workersOf, type LiveView } from './live.js';
import { ChatPosts } from './posts.js';
import { fieldLine, isFieldLine } from './tags.js';
import { answerIn, noteAsked, turnAsker, workingFor } from './askers.js';
import { KeptChats } from './kept.js';
import { parsedLine } from './lines.js';
import { ChatProcess, pidsOf } from './process.js';
import { ChatQueues, turnLine, type TurnInput } from './queue.js';
import type { ChatRunnerDeps } from './runner-deps.js';
import { firstLine, noteUsage, placeOf, type ChatPlace } from './runtime.js';
import { coverStopped, Turn, type TurnView } from './turn.js';
import { BUSY, ENDED_EARLY, GRACE_MS, KEEP_MS, LIVE_FULL, LIVE_MAX, LIVE_MAX_MS, LIVE_NOTE, NO_REPLY, RUNNING_MAX, START_FAILED, TURN_MAX_MS } from './turn-limits.js';

export type { ChatPids, ChatSignal } from './process.js';
export type { ChatRunnerDeps } from './runner-deps.js';
export { LIVE_MAX, RUNNING_MAX } from './turn-limits.js';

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
    this.kept = new KeptChats(deps, { quiet: (proc) => this.quiet(proc), untaken: (proc, turn) => { this.left(proc, turn, START_FAILED); }, ageMax: (deps.liveMaxMs ?? LIVE_MAX_MS) - (deps.turnMaxMs ?? TURN_MAX_MS) });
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
    this.retireIfMoved(proc, input);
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
    if (!this.kept.room(this.procs.values(), LIVE_MAX, this.placeOf(input).side)) throw new ApiError(LIVE_FULL, 429);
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

  readonly videoTurn = (stream: string) => {
    const proc = [...this.procs.values()].find((p) => p.stream === stream && p.open);
    return proc?.current === undefined ? null : { chat: proc.chat, after: proc.current.id, users: turnAsker(proc) };
  };

  readonly chatOfStream = (stream: string): string | null => [...this.procs.values()].find((proc) => proc.stream === stream && proc.open)?.chat ?? null;

  readonly poll = async (stream: string, questions: ChatQuestion[]) => {
    const proc = [...this.procs.values()].find((entry) => entry.stream === stream && entry.open);
    const turn = proc?.current;
    if (!proc || !turn || proc.runtime === 'claude' || turnAsker(proc).length !== 1) return null;
    const id = approvalId();
    noteAsked(proc, { t: 'ask', id, of: turn.answers }, undefined);
    return turn.poll(id, questions, () => this.deps.now());
  };

  readonly askersOfStream = (stream: string): string[] => turnAsker([...this.procs.values()].find((proc) => proc.stream === stream && proc.runtime === 'agy'));

  private placeOf(input: TurnInput | undefined): ChatPlace {
    return placeOf(this.deps.runner, input);
  }

  private quiet(proc: ChatProcess): boolean {
    return proc.turns.size === 0 && !this.live.working(proc.chat) && !this.jobsLive(proc);
  }

  private retireIfMoved(proc: ChatProcess | undefined, input: TurnInput): void {
    const place = this.placeOf(input);
    if (proc === undefined || !proc.open || (proc.runtime === place.runtime && proc.bound === place.bound)) return;
    proc.retire();
    this.endRetired(proc);
  }

  private endRetired(proc: ChatProcess): void {
    if (proc.retiring && this.quiet(proc)) proc.end();
  }

  private launch(input: TurnInput, more: readonly TurnInput[] = []): void {
    const place = this.placeOf(input);
    const start = this.deps.sessions.begin(input.chat, place.runtime, input.id);
    const child = place.setup !== null && this.deps.runner !== undefined ? this.deps.runner.spawn(place.setup) : this.deps.spawn();
    const proc = new ChatProcess(input.chat, child, {
      line: (from, text) => { this.line(from, text); },
      gone: (from) => { this.gone(from); },
      failed: (from) => { this.gone(from, START_FAILED); },
      signal: this.deps.signal,
    }, this.deps.graceMs ?? GRACE_MS, place.side, place.runtime, place.bound);
    this.procs.set(input.chat, proc);
    this.live.alive(input.chat, true);
    this.track(proc, input);
    proc.sendFirst(firstLine(this.deps.history, input, start, place.runtime, proc.stream), (err) => { this.unstarted(proc, err); });
    for (const next of more) this.hand(proc, next);
    proc.later(this.deps.liveMaxMs ?? LIVE_MAX_MS, () => { proc.end(LIVE_NOTE); });
    log.info({ chat: input.chat, turn: input.id, live: this.procs.size, running: this.runningCount() }, 'chat: an agent session started for a chat');
  }

  private pump(): void {
    for (const chat of this.queues.chats()) {
      const proc = this.procs.get(chat);
      if (proc !== undefined) {
        if (proc.open && (proc.busy || this.runningCount() < RUNNING_MAX)) for (const input of this.queues.take(chat)) this.hand(proc, input);
      } else if (this.runningCount() < RUNNING_MAX && this.kept.room(this.procs.values(), LIVE_MAX, this.placeOf(this.queues.first(chat)).side)) this.drain(chat);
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
    const stopped = coverStopped(chat, this.queues.take(chat).map((input) => input.id), running, this.turns, this.deps.now());
    if (stopped !== null) this.deliverLogged(stopped);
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
    else if (value.t === 'file') proc.files.add(value);
    else if (value.t === 'usage') noteUsage(proc.chat, value);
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
    this.endRetired(proc);
    this.pump();
  }

  private idle(proc: ChatProcess): void {
    this.endRetired(proc);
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

  private unstarted(proc: ChatProcess, err: unknown): void {
    const failure = err instanceof ApiError ? err.message : START_FAILED;
    for (const turn of [...proc.turns.values()]) this.left(proc, turn, failure);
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
    if (turn !== undefined) await applyShare(turn, value, shareCopyOf(value, proc.files, this.deps), this.deps.now);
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
