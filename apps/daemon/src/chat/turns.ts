import { turnEventOf } from '@metro-labs/core/chat';
import { jobLine, type JobEnd } from '@metro-labs/core/chat-job';
import type { ChatDecision, ChatQuestion } from '@metro-labs/core/chat-question';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { closed, ReplySaves } from './saves.js';
import { Withdrawals } from './withdraw.js';
import { WorkLeft } from './work-left.js';
import { applyShare, shareCopyOf } from './share-line.js';
import { ChatLive, showsLive, stopWorkersIn, workersOf, type LiveModelUse, type LiveView, type LiveWorker } from './live.js';
import { ChatPosts } from './posts.js';
import { PrivateChats } from './private-chats.js';
import { isMetaLine, metaLine } from './tags.js';
import { answerIn, noteAsked, pollIn, turnAsker, videoTurnOf, workingFor } from './askers.js';
import { KeptChats } from './kept.js';
import { parsedLine } from './lines.js';
import { ChatProcess, haltIn, hurryIn, pidsOf, revisedBy, turnOf } from './process.js';
import { ChatQueues, turnLine, type RunTurn, type TurnInput } from './queue.js';
import { ChannelRuns } from './runs.js';
import type { ChatRunnerDeps } from './runner-deps.js';
import { beforeOf, firstLine, noteUsage, placeOf, type ChatPlace } from './runtime.js';
import { coverStopped, NOT_STARTED, Turn, turnFor, type TurnView } from './turn.js';
import { AT_WORK, BUSY, ENDED_EARLY, GRACE_MS, KEEP_MS, LIVE_FULL, LIVE_MAX, LIVE_MAX_MS, LIVE_NOTE, NO_REPLY, RUNNING_MAX, START_FAILED, TURN_MAX_MS } from './turn-limits.js';

export type { ChatPids, ChatSignal } from './process.js';
export type { ChatRunnerDeps } from './runner-deps.js';
export { LIVE_MAX, RUNNING_MAX } from './turn-limits.js';
export type ChatTurnView = TurnView & { queued: string[] };

export class ChatTurns {
  private readonly turns = new Map<string, Turn>();
  private readonly procs = new Map<string, ChatProcess>();
  private readonly caps = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly queues = new ChatQueues();
  private readonly secret: PrivateChats;
  private readonly live: ChatLive;
  private readonly posts: ChatPosts;
  private readonly kept: KeptChats;
  private readonly saves: ReplySaves;
  private readonly runs: ChannelRuns;
  private readonly left: WorkLeft;
  private readonly withdrawals: Withdrawals;

  constructor(private readonly deps: ChatRunnerDeps) {
    this.posts = new ChatPosts(deps);
    this.withdrawals = new Withdrawals({ turns: this.turns, queues: this.queues, posts: this.posts, left: () => this.left, procOf: (chat) => this.procs.get(chat), settled: (proc, id) => { this.clearCap(id); this.endRetired(proc); this.pump(); }, waitMs: deps.dropMs });
    this.secret = new PrivateChats((chat) => { this.closeEphemeral(chat, true); }, deps.privateAwayMs);
    this.live = new ChatLive((chat, running) => { if (!this.isEphemeral(chat)) deps.workers?.(chat, running); }, deps.now);
    this.runs = new ChannelRuns(deps, { over: (input) => { haltIn(this.procs.get(input.chat), input.id); }, again: (input) => { this.kept.endIfUnfit(this.procs.get(input.chat), input); this.enqueue(input); this.pump(); } });
    this.saves = new ReplySaves(deps, (turn, saved) => { this.saved(turn, saved); }, this.isEphemeral, this.runs.deliver);
    this.left = new WorkLeft(deps, (input) => { this.route(input); }, (turn) => { this.saves.save(turn); });
    this.kept = new KeptChats(deps, { quiet: this.quiet, untaken: (proc, turn) => { this.cutOff(proc, turn, START_FAILED); }, ageMax: (deps.liveMaxMs ?? LIVE_MAX_MS) - (deps.turnMaxMs ?? TURN_MAX_MS) });
  }

  readonly isEphemeral = (chat: string): boolean => this.secret.has(chat);
  readonly privateSpent = (chat: string, use: LiveModelUse): void => { if (this.isEphemeral(chat)) this.live.spent(chat, use); };
  readonly runningCount = (): number => [...this.procs.values()].filter((proc) => proc.busy).length;
  readonly liveCount = (): number => this.procs.size;
  readonly liveChats = (): string[] => [...this.procs.keys()].filter((chat) => !this.isEphemeral(chat));
  readonly workingCount = (): number => [...this.procs.values()].filter((proc) => !this.quiet(proc)).length + this.queues.chats().length + this.saves.waiting;
  readonly restore = (): void => { this.left.restore(); };
  readonly hold = (input: TurnInput): void => { this.enqueue(input); this.left.took(input); this.pump(); };

  async closeAll(note: string, waitMs: number, forget = false): Promise<void> {
    this.left.close(forget);
    this.runs.close();
    for (const proc of this.procs.values()) proc.end(note);
    await closed(() => ({ unsaved: this.saves.waiting, sessions: this.procs.size }), waitMs);
    for (const chat of this.secret.all()) this.deps.removeEphemeral?.(chat);
  }

  find(id: string): Turn | undefined {
    this.sweep();
    return this.turns.get(id);
  }

  readonly chatOf = (id: string): string | null => this.find(id)?.chat ?? this.queues.chatOf(id);

  start(input: TurnInput): { queued: boolean } {
    this.sweep();
    this.secret.check(input.chat, input.ephemeral === true, this.procs.has(input.chat));
    this.left.wrote(input.chat);
    const known = this.turns.get(input.id);
    if (known?.chat === input.chat) {
      if (known.done) this.saves.again(known);
      return { queued: false };
    }
    if (this.queues.chatOf(input.id) === input.chat) return { queued: true };
    const routed = this.route(input);
    if (input.ephemeral !== true) this.left.took(input);
    return routed;
  }

  run(input: RunTurn): void {
    this.sweep();
    if ((this.procs.get(input.chat)?.turns.size ?? 0) > 0 || this.queues.waiting(input.chat)) throw new ApiError(AT_WORK, 409);
    if (this.runningCount() >= RUNNING_MAX) throw new ApiError(BUSY, 429);
    this.route(input);
    this.runs.took(input);
    this.left.heard(input);
  }

  private route(input: TurnInput): { queued: boolean } {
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
      this.secret.watched(turn.chat);
      await turn.changed(after, waitMs);
      return this.viewOf(turn, after);
    }
    const chat = await this.queues.moved(id, waitMs);
    const started = this.find(id);
    if (started !== undefined) return this.viewOf(started, after);
    if (this.queues.chatOf(id) === null) throw new ApiError(NO_REPLY, 404);
    return { ...NOT_STARTED, queued: this.queues.ids(chat) };
  }

  readonly watchLive = (chat: string, after: number, waitMs: number): Promise<LiveView> => { this.secret.watched(chat); return this.live.watch(chat, after, waitMs); };

  stop(id: string): boolean {
    const turn = this.find(id);
    const chat = turn?.chat ?? this.queues.chatOf(id);
    if (chat === null || turn?.done === true) return false;
    const proc = this.procs.get(chat);
    const current = proc?.current;
    this.left.stopped(chat, current, this.queues.ids(chat), this.live.holding(chat));
    const stopped = coverStopped(chat, this.runs.released(this.queues.take(chat)), current, this.turns, this.deps.now());
    if (stopped !== null) this.saves.save(stopped);
    if (current !== undefined) proc?.halt(current);
    return true;
  }

  stopAll(chat: string): boolean {
    const proc = this.procs.get(chat);
    const id = proc?.current?.id ?? this.queues.first(chat)?.id;
    this.deps.pool?.().forget(chat);
    if (id !== undefined) this.stop(id);
    this.left.forget(chat);
    proc?.end();
    return proc !== undefined || id !== undefined;
  }

  readonly now = (id: string): boolean => hurryIn(this.procs.get(this.chatOf(id) ?? ''), id, this.turns.get(id), this.queues);
  readonly stopWorkers = (chat: string, worker: string | null = null): boolean => [this.deps.pool?.().stop(chat, worker), stopWorkersIn(this.procs.get(chat), this.live, worker)].includes(true);
  readonly browser = (chat: string, id: string | null): void => { this.live.browser(chat, id); };
  readonly pooled = (chat: string, workers: LiveWorker[]): void => { this.live.pooled(chat, workers); };
  readonly report = (input: TurnInput): Promise<void> => this.ready(input.chat).then(() => { this.route(input); });
  readonly withdraw = (id: string, chat: string, user: string): Promise<boolean> => this.withdrawals.withdraw(id, chat, user);
  readonly answer = (id: string, approval: string, decision: ChatDecision, user: string): boolean => this.answerLive(this.find(id)?.chat ?? '', approval, decision, user);

  readonly answerLive = (chat: string, approval: string, decision: ChatDecision, user: string): boolean => answerIn(this.procs.get(chat), approval, decision, user);
  readonly askersOf = (chat: string): string[] => workingFor(this.procs.get(chat));
  readonly jobEnded = (stream: string, job: JobEnd): void => this.openStream(stream)?.send(jobLine(job));

  private readonly jobsLive = (proc: ChatProcess): boolean => (this.deps.liveJobs?.(proc.stream) ?? 0) > 0;
  private readonly viewOf = (turn: Turn, after: number): ChatTurnView => ({ ...turn.view(after), queued: this.queues.ids(turn.chat) });

  private enqueue(input: TurnInput): { queued: boolean } {
    this.queues.add(input);
    this.procs.get(input.chat)?.current?.nudge();
    if (input.ephemeral !== true) log.info({ chat: input.chat, turn: input.id, waiting: this.queues.ids(input.chat).length }, 'chat: a message waits for a free place to be answered');
    return { queued: true };
  }

  private track(proc: ChatProcess, input: TurnInput): Turn {
    const turn = turnFor(input, this.deps.now());
    for (const id of turn.answers) this.turns.set(id, turn);
    proc.turns.set(input.id, turn);
    proc.wrote(input);
    if (turn.kind !== 'reply') this.live.post(input.chat, turn);
    this.kept.handed(proc, input);
    this.caps.set(input.id, setTimeout(() => { proc.halt(turn); }, input.effort === 'persistent' ? (this.deps.liveMaxMs ?? LIVE_MAX_MS) : (this.deps.turnMaxMs ?? TURN_MAX_MS)));
    return turn;
  }

  private hand(proc: ChatProcess, input: TurnInput): void {
    this.track(proc, input);
    proc.send(turnLine(input));
    if (!proc.ephemeral) log.info({ chat: input.chat, turn: input.id }, 'chat: a message went to the agent session of its chat');
  }

  readonly ready = (chat: string, ephemeral = false): Promise<void> => (ephemeral ? Promise.resolve() : this.deps.sessions.load(chat));
  readonly privateSeen = (chat: string): void => { this.secret.seen(chat); };

  closeEphemeral(chat: string, away = false): void {
    if (away) this.secret.rest(chat);
    else this.secret.close(chat);
    this.queues.take(chat);
    this.forgetPrivate(chat);
    const proc = this.procs.get(chat);
    if (proc === undefined) this.secret.ended(chat);
    else proc.end();
  }

  private forgetPrivate(chat: string): void {
    for (const [id, turn] of this.turns) if (turn.chat === chat) { this.clearCap(id); this.turns.delete(id); }
    this.live.drop(chat);
    this.deps.removeEphemeral?.(chat);
  }

  private readonly openStream = (stream: string): ChatProcess | undefined => [...this.procs.values()].find((proc) => proc.stream === stream && proc.open);
  readonly videoTurn = (stream: string) => videoTurnOf(this.openStream(stream));
  readonly chatOfStream = (stream: string): string | null => this.openStream(stream)?.chat ?? null;
  readonly poll = (stream: string, questions: ChatQuestion[]) => pollIn(this.openStream(stream), questions, () => this.deps.now(), (chat) => { this.live.changed(chat); });
  readonly askersOfStream = (stream: string): string[] => turnAsker([...this.procs.values()].find((proc) => proc.stream === stream && proc.runtime === 'agy'));

  private readonly placeOf = (input: TurnInput | undefined): ChatPlace => placeOf(this.deps.runner, input);
  private readonly quiet = (proc: ChatProcess): boolean => proc.turns.size === 0 && !this.live.holding(proc.chat) && !this.jobsLive(proc);

  private retireIfMoved(proc: ChatProcess | undefined, input: TurnInput): void {
    const place = this.placeOf(input);
    if (proc === undefined || !proc.open || (proc.runtime === place.runtime && proc.bound === place.bound)) return;
    proc.retire();
    this.endRetired(proc);
  }

  private launch(input: TurnInput, more: readonly TurnInput[] = []): void {
    const place = this.placeOf(input);
    const ephemeral = input.ephemeral === true;
    const start = ephemeral ? { current: null, resume: null, from: null } : this.deps.sessions.begin(input.chat, place.runtime, beforeOf(input));
    const child = place.setup !== null && this.deps.runner !== undefined ? this.deps.runner.spawn(place.setup) : this.deps.spawn();
    const proc = new ChatProcess(input.chat, child, {
      line: (from, text) => { this.line(from, text); },
      gone: (from) => { this.gone(from); },
      failed: (from) => { this.gone(from, START_FAILED); },
      signal: this.deps.signal,
    }, this.deps.graceMs ?? GRACE_MS, place.side, place.runtime, place.bound, ephemeral);
    this.procs.set(input.chat, proc);
    this.live.alive(input.chat, true);
    this.track(proc, input);
    proc.sendFirst(firstLine(this.deps.history, input, start, place.runtime, proc.stream), (err) => { this.unstarted(proc, err); });
    for (const next of more) this.hand(proc, next);
    proc.later(this.deps.liveMaxMs ?? LIVE_MAX_MS, () => {
      if (!proc.busy && !this.live.holding(proc.chat)) this.left.forget(proc.chat);
      proc.end(LIVE_NOTE);
    });
    if (!ephemeral) log.info({ chat: input.chat, turn: input.id, live: this.procs.size, running: this.runningCount() }, 'chat: an agent session started for a chat');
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
      log.warn({ err: errMsg(err), chat: this.isEphemeral(chat) ? 'private' : chat, messages: more.length + 1 }, 'chat: the messages waiting in this chat could not start, so Metro tries again soon');
      this.left.later(chat);
    }
  }

  private line(proc: ChatProcess, text: string): void {
    const value = parsedLine(proc.tag, text);
    if (!isRecord(value)) return;
    if (value.t === 'pid') proc.pids = pidsOf(value) ?? proc.pids;
    else if (value.t === 'took') this.kept.took(proc, value.r);
    else if (value.t === 'dropped') this.withdrawals.dropped(proc, value);
    else if (value.t === 'call' || value.t === 'ask') noteAsked(proc, value, this.deps.asked);
    else if (isMetaLine(value)) metaLine(proc, value, this.deps);
    else proc.queued(() => this.apply(proc, value));
  }

  private readonly endRetired = (proc: ChatProcess): void => { if (proc.retiring && this.quiet(proc)) proc.end(); };

  private async apply(proc: ChatProcess, value: Record<string, unknown>): Promise<void> {
    if (value.t === 'share') await applyShare(turnOf(proc, value.r), value, shareCopyOf(value, proc.files, this.deps, proc.ephemeral), this.deps.now);
    else if (value.t === 'file') proc.files.add(value);
    else if (value.t === 'usage') noteUsage(proc, value);
    else if (value.t === 'post') this.openPost(proc, value.r);
    else if (value.t === 'shells') this.live.shells(proc.chat, value.count);
    else if (value.t === 'workers') this.live.workers(proc.chat, workersOf(value.workers));
    else if (value.t === 'revise') revisedBy(proc, value, (turn) => { this.saves.save(turn); });
    else if (value.t === 'idle') this.idle(proc);
    else this.event(proc, value);
    this.left.working(proc.chat, this.live.holding(proc.chat) || this.jobsLive(proc));
  }

  private openPost(proc: ChatProcess, r: unknown): void {
    if (typeof r !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(r) || proc.turns.has(r) || this.turns.has(r)) return;
    const post = new Turn(r, proc.chat, this.deps.now(), [], 'post', proc.lastAsked);
    proc.turns.set(r, post);
    this.turns.set(r, post);
    this.live.post(proc.chat, post);
    if (!proc.ephemeral) log.info({ chat: proc.chat, post: r }, 'chat: the agent posts a message by itself');
  }

  private event(proc: ChatProcess, value: Record<string, unknown>): void {
    const event = turnEventOf(value);
    const turn = turnOf(proc, value.r);
    if (event === null || turn === undefined || turn.done) return;
    turn.apply(event, this.deps.now());
    if (showsLive(turn, event)) this.live.changed(proc.chat);
    if (turn.done) this.ended(proc, turn);
  }

  private ended(proc: ChatProcess, turn: Turn): void {
    this.left.ended(proc, turn, proc.ending, this.runs.ended(turn, proc.ending && proc.stopping !== turn.id));
    proc.turns.delete(turn.id);
    if (turn.waitsOnWorkers && turn.kind !== 'run') proc.revisable.set(turn.id, turn);
    this.clearCap(turn.id);
    if (proc.stopping === turn.id) proc.stopping = null;
    if (!proc.ephemeral) log.info({ chat: turn.chat, turn: turn.id, kind: turn.kind, state: turn.reply().state }, 'chat: a reply ended');
    this.saves.save(turn);
    this.endRetired(proc);
    this.pump();
  }

  private idle(proc: ChatProcess): void {
    if (this.quiet(proc) && !this.queues.waiting(proc.chat)) this.left.quiet(proc.chat);
    this.endRetired(proc);
    if (proc.turns.size > 0 || !proc.open || this.jobsLive(proc) || this.kept.keep(proc)) return;
    if (!proc.ephemeral) log.info({ chat: proc.chat }, 'chat: nothing runs in this chat any more, so its agent session ends');
    proc.end();
  }

  private cutOff(proc: ChatProcess, turn: Turn, failure: string): void {
    proc.turns.delete(turn.id);
    this.clearCap(turn.id);
    if (turn.kind === 'post' && turn.empty) {
      this.turns.delete(turn.id);
      this.live.settled(proc.chat, turn);
      return;
    }
    const stopped = proc.stopping === turn.id || (turn.kind === 'reply' && proc.ending) || turn.kind === 'post';
    if (!stopped && !proc.ephemeral) log.warn({ chat: proc.chat, turn: turn.id, said: proc.said }, 'chat: the agent session ended before this reply');
    turn.finish(stopped ? 'stopped' : 'error', stopped ? null : failure, this.deps.now());
    this.left.ended(proc, turn, true, this.runs.ended(turn, !stopped));
    this.saves.save(turn);
  }

  private unstarted(proc: ChatProcess, err: unknown): void {
    for (const turn of [...proc.turns.values()]) this.cutOff(proc, turn, err instanceof ApiError ? err.message : START_FAILED);
  }

  private gone(proc: ChatProcess, failure = ENDED_EARLY): void {
    for (const turn of [...proc.turns.values()]) this.cutOff(proc, turn, failure);
    this.kept.gone(proc);
    if (this.procs.get(proc.chat) === proc) this.procs.delete(proc.chat);
    this.live.alive(proc.chat, false);
    if (this.secret.isClosed(proc.chat)) this.forgetPrivate(proc.chat);
    this.secret.ended(proc.chat);
    if (!proc.ephemeral) log.info({ chat: proc.chat, live: this.procs.size }, 'chat: an agent session ended');
    this.pump();
    if (!this.procs.has(proc.chat)) this.left.later(proc.chat);
  }

  private readonly clearCap = (id: string): void => { clearTimeout(this.caps.get(id)); this.caps.delete(id); };

  private saved(turn: Turn, { gone, limited }: { gone: boolean; limited: boolean }): void {
    if (turn.kind === 'post' && this.isEphemeral(turn.chat)) this.live.changed(turn.chat);
    else if (turn.kind !== 'reply') this.live.settled(turn.chat, turn);
    if (limited && turn.kind === 'post') this.posts.hold({ chat: turn.chat, id: turn.id, after: turn.after, reply: turn.reply() });
    if (gone) this.dropGone(turn.chat);
    this.pump();
  }

  private dropGone(chat: string): void {
    this.left.gone(chat);
    this.runs.forget(chat);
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
