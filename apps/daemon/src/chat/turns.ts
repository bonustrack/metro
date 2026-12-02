import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { chatLine, turnEventOf, type ChatFile, type ChatPart } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { deliverReply, type DeliveryDeps } from './delivery.js';
import { shareIndexOf, shareOf, type ShareInput } from './files.js';
import { CappedLines } from './lines.js';
import { ChatQueues, turnLine, type TurnInput } from './queue.js';
import type { ChatSessions } from './sessions.js';
import { Turn, type TurnView } from './turn.js';

export const RUNNING_MAX = 3;
const KEEP_MS = 10 * 60_000;
const TURN_MAX_MS = 2 * 60 * 60_000;
const GRACE_MS = 15_000;
const LINE_MAX = 1024 * 1024;
const STDERR_KEPT = 2_000;
const PID_MAX = 4_194_304;
const SHARE_MAX_MS = 60_000;
const HELD: ChatPart = { type: 'text', text: '' };
const START_FAILED = 'The agent could not start this reply.';
const ENDED_EARLY = 'The agent stopped before it finished this reply.';

export type ChatSignal = 'SIGTERM' | 'SIGKILL';

export interface ChatPids {
  pid: number;
  group: number | null;
}

export type ChatTurnView = TurnView & { queued: string[] };

export interface ChatRunnerDeps extends DeliveryDeps {
  spawn: () => ChildProcessWithoutNullStreams;
  signal: (child: ChildProcessWithoutNullStreams, pids: ChatPids | null, signal: ChatSignal) => void;
  sessions: ChatSessions;
  share?: (input: ShareInput) => Promise<ChatFile>;
  graceMs?: number;
  turnMaxMs?: number;
}

interface Running {
  turn: Turn;
  child: ChildProcessWithoutNullStreams;
  pids: ChatPids | null;
  stopping: boolean;
  ending: boolean;
  exited: boolean;
  drained: boolean;
  timers: ReturnType<typeof setInterval>[];
  stderr: string;
  queue: Promise<void>;
}

const CLI_LINE = /^metro chat: [^\n]{0,300}$/;

const cliLines = (text: string): string[] => text.split('\n').filter((line) => CLI_LINE.test(line)).slice(-3);

const within = <T>(work: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('the shared file took too long to copy'));
    }, ms);
  });
  return Promise.race([work, late]).finally(() => {
    clearTimeout(timer);
  });
};

const pidOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value > 1 && value <= PID_MAX ? value : null);

function pidsOf(value: Record<string, unknown>): ChatPids | null {
  const pid = pidOf(value.pid);
  return pid === null ? null : { pid, group: pidOf(value.group) };
}

const NO_REPLY = 'The agent has no reply in progress for this message.';

export class ChatTurns {
  private readonly turns = new Map<string, Turn>();
  private readonly running = new Map<string, Running>();
  private readonly queues = new ChatQueues();

  constructor(private readonly deps: ChatRunnerDeps) {}

  private get grace(): number {
    return this.deps.graceMs ?? GRACE_MS;
  }

  readonly runningCount = (): number => this.running.size;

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
      if (known.done && !this.running.has(known.id)) this.again(known);
      return { queued: false };
    }
    if (this.queues.chatOf(input.id) === input.chat) return { queued: true };
    if (this.current(input.chat) !== undefined || this.queues.waiting(input.chat)) return this.enqueue(input);
    if (this.running.size >= RUNNING_MAX) throw new ApiError(`The agent is already answering ${String(RUNNING_MAX)} chats. Try again in a moment.`, 429);
    this.launch([input]);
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

  stop(id: string): boolean {
    const turn = this.find(id);
    const chat = turn?.chat ?? this.queues.chatOf(id);
    if (chat === null) return false;
    const run = this.runningIn(chat);
    if (turn !== undefined && run?.turn !== turn) return false;
    this.dropStopped(chat, run?.turn);
    if (run !== undefined) this.halt(run);
    return true;
  }

  answer(id: string, approval: string, allow: boolean): boolean {
    const turn = this.find(id);
    const run = turn === undefined ? undefined : this.running.get(turn.id);
    if (run === undefined) return false;
    this.send(run, { t: 'answer', id: approval, allow });
    return true;
  }

  private viewOf(turn: Turn, after: number): ChatTurnView {
    return { ...turn.view(after), queued: this.queues.ids(turn.chat) };
  }

  private current(chat: string): Turn | undefined {
    return [...this.turns.values()].find((turn) => turn.chat === chat && turn.delivery === 'pending');
  }

  private runningIn(chat: string): Running | undefined {
    return [...this.running.values()].find((run) => run.turn.chat === chat);
  }

  private enqueue(input: TurnInput): { queued: boolean } {
    this.queues.add(input);
    this.current(input.chat)?.nudge();
    log.info({ chat: input.chat, turn: input.id, waiting: this.queues.ids(input.chat).length }, 'chat: a message waits for the reply in progress in its chat');
    return { queued: true };
  }

  private launch(inputs: TurnInput[]): void {
    const last = inputs.at(-1);
    if (last === undefined) return;
    const child = this.deps.spawn();
    const turn = new Turn(last.id, last.chat, this.deps.now(), inputs.map((input) => input.id));
    const run: Running = { turn, child, pids: null, stopping: false, ending: false, exited: false, drained: false, timers: [], stderr: '', queue: Promise.resolve() };
    for (const input of inputs) this.turns.set(input.id, turn);
    this.running.set(turn.id, run);
    this.wire(run);
    child.stdin.write(chatLine(turnLine(inputs, last, this.deps.sessions.of(last.chat))));
    run.timers.push(setTimeout(() => { this.halt(run); }, this.deps.turnMaxMs ?? TURN_MAX_MS));
    log.info({ chat: last.chat, turn: turn.id, messages: inputs.length, running: this.running.size }, 'chat: a turn started');
  }

  private pump(): void {
    for (const chat of this.queues.chats()) {
      if (this.running.size >= RUNNING_MAX) return;
      if (this.current(chat) === undefined) this.drain(chat);
    }
  }

  private drain(chat: string): void {
    const inputs = this.queues.take(chat);
    try {
      this.launch(inputs);
    } catch (err) {
      log.warn({ err: errMsg(err), chat, messages: inputs.length }, 'chat: the messages waiting in this chat could not start, so they stay unanswered');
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

  private halt(run: Running): void {
    if (this.running.get(run.turn.id) !== run) return;
    run.stopping = true;
    this.send(run, { t: 'stop' });
    this.end(run);
  }

  private again(turn: Turn): void {
    log.info({ chat: turn.chat, turn: turn.id, delivery: turn.delivery }, 'chat: this message was already answered here, so it is not run again');
    if (turn.delivery !== 'failed') return;
    turn.redelivering();
    this.deliverLogged(turn);
  }

  private send(run: Running, value: Record<string, unknown>): void {
    if (run.child.stdin.writable) run.child.stdin.write(chatLine(value));
  }

  private end(run: Running): void {
    if (run.ending) return;
    run.ending = true;
    run.timers.push(setTimeout(() => { this.terminate(run); }, this.grace));
  }

  private terminate(run: Running): void {
    if (run.exited) return;
    log.info({ turn: run.turn.id, known: run.pids !== null }, 'chat: the turn did not end by itself, so it is asked to end');
    this.signal(run, 'SIGTERM');
    run.timers.push(
      setInterval(() => {
        if (run.exited) return;
        log.warn({ turn: run.turn.id }, 'chat: the turn did not end after SIGTERM, so it is killed');
        this.signal(run, 'SIGKILL');
      }, this.grace),
    );
  }

  private signal(run: Running, signal: ChatSignal): void {
    try {
      this.deps.signal(run.child, run.pids, signal);
    } catch (err) {
      log.warn({ err: errMsg(err), turn: run.turn.id, signal }, 'chat: a signal could not reach the turn, it is still running');
    }
  }

  private wire(run: Running): void {
    const reader = new CappedLines(LINE_MAX, (line) => { this.line(run, line); }, (bytes) => {
      log.warn({ turn: run.turn.id, bytes }, 'chat: a turn line was over the limit, so it was dropped');
    });
    run.child.stdout.on('data', (chunk: Buffer) => { reader.push(chunk); });
    run.child.stdout.on('end', () => {
      reader.end();
      this.drained(run);
    });
    run.child.stdout.on('error', (err) => {
      log.warn({ err: errMsg(err), turn: run.turn.id }, 'chat: the turn output failed');
      this.drained(run);
    });
    run.child.stderr.on('data', (chunk: Buffer) => {
      run.stderr = (run.stderr + chunk.toString('utf8')).slice(-STDERR_KEPT);
    });
    run.child.stdin.on('error', (err) => {
      log.debug({ err: errMsg(err), turn: run.turn.id }, 'chat: the turn input closed');
    });
    run.child.on('error', (err) => { this.failed(run, err); });
    run.child.on('exit', (code) => { this.exited(run, code); });
  }

  private failed(run: Running, err: Error): void {
    if (run.child.pid !== undefined) {
      log.warn({ err: errMsg(err), turn: run.turn.id }, 'chat: a signal could not reach the turn, it is still running');
      return;
    }
    log.warn({ err: errMsg(err), turn: run.turn.id }, 'chat: the turn could not start');
    this.settle(run, START_FAILED);
  }

  private exited(run: Running, code: number | null): void {
    run.exited = true;
    if (!run.turn.done && code !== 0) log.warn({ turn: run.turn.id, code, said: cliLines(run.stderr) }, 'chat: the turn ended early');
    if (!run.drained) run.timers.push(setTimeout(() => { this.held(run); }, this.grace));
    this.settleWhenDone(run);
  }

  private held(run: Running): void {
    log.warn({ turn: run.turn.id }, 'chat: the turn exited but its output is still held open, so what is left of it is killed');
    this.signal(run, 'SIGKILL');
    this.drained(run);
  }

  private drained(run: Running): void {
    run.drained = true;
    this.settleWhenDone(run);
  }

  private settleWhenDone(run: Running): void {
    if (!run.exited || !run.drained) return;
    this.queued(run, () => {
      this.settle(run, ENDED_EARLY);
    });
  }

  private queued(run: Running, step: () => Promise<void> | void): void {
    run.queue = run.queue.then(step).catch((err: unknown) => {
      log.warn({ err: errMsg(err), turn: run.turn.id }, 'chat: a turn line could not be applied');
    });
  }

  private async share(run: Running, value: Record<string, unknown>): Promise<void> {
    const n = shareIndexOf(value);
    if (n === null || run.turn.done) return;
    run.turn.apply({ t: 'part', n, part: HELD }, this.deps.now());
    const share = shareOf(value);
    const copied = share === null ? undefined : this.deps.share?.({ ...share, chat: run.turn.chat, message: run.turn.id });
    if (copied === undefined) return;
    try {
      const file = await within(copied, SHARE_MAX_MS);
      run.turn.apply({ t: 'part', n, part: { type: 'file', file } }, this.deps.now());
      log.info({ turn: run.turn.id, bytes: file.size }, 'chat: the agent shared a file');
    } catch {
      log.warn({ turn: run.turn.id }, 'chat: a file the agent shared could not be copied, so it is left out');
    }
  }

  private line(run: Running, text: string): void {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      log.debug({ turn: run.turn.id, length: text.length }, 'chat: a turn line was not JSON');
      return;
    }
    if (!isRecord(value)) return;
    if (value.t === 'pid') run.pids = pidsOf(value) ?? run.pids;
    else if (value.t === 'session' && typeof value.id === 'string') this.deps.sessions.keep(run.turn.chat, value.id);
    else if (value.t === 'share') this.queued(run, () => this.share(run, value));
    else this.queued(run, () => {
      this.event(run, value);
    });
  }

  private event(run: Running, value: Record<string, unknown>): void {
    const event = turnEventOf(value);
    if (event === null) return;
    run.turn.apply(event, this.deps.now());
    if (event.t === 'done') this.end(run);
  }

  private settle(run: Running, failure: string): void {
    if (this.running.get(run.turn.id) !== run) return;
    this.running.delete(run.turn.id);
    for (const timer of run.timers) clearTimeout(timer);
    if (!run.turn.done) run.turn.finish(run.stopping ? 'stopped' : 'error', run.stopping ? null : failure, this.deps.now());
    log.info({ chat: run.turn.chat, turn: run.turn.id, state: run.turn.reply().state }, 'chat: a turn ended');
    this.deliverLogged(run.turn);
    this.pump();
  }

  private deliverLogged(turn: Turn): void {
    deliverReply(turn, this.deps)
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err), turn: turn.id }, 'chat: the reply could not be saved');
        turn.delivered(false, this.deps.now());
        return { gone: false };
      })
      .then(({ gone }) => {
        if (gone) this.dropGone(turn.chat);
        this.pump();
      })
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err), chat: turn.chat }, 'chat: the messages waiting in this chat could not start');
      });
  }

  private dropGone(chat: string): void {
    const dropped = this.queues.take(chat).length;
    if (dropped > 0) log.warn({ chat, dropped }, 'chat: metro.box refused the reply because this chat is gone or closed to this agent, so the messages waiting in it are dropped');
  }

  private sweep(): void {
    const cutoff = this.deps.now() - KEEP_MS;
    for (const [id, turn] of this.turns) if (!this.running.has(turn.id) && turn.settledAt !== null && turn.settledAt < cutoff) this.turns.delete(id);
  }
}
