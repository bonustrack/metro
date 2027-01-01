import type { Readable, Writable } from 'node:stream';
import { chatLine, chatPartOf } from '@metro-labs/core/chat';
import { newId } from '@metro-labs/core/ids';
import { errMsg, log } from '@metro-labs/core/log';
import type { RunnerRuntime } from '@metro-labs/core/runner-link';
import { CappedLines } from './lines.js';
import { isOwnMessage, turnLine, type ChatQueues, type TurnInput } from './queue.js';
import { SentFiles } from './sent-files.js';
import { streamEnded } from './stream-ended.js';
import type { Turn } from './turn.js';

const LINE_MAX = 1024 * 1024;
const STDERR_KEPT = 2_000;
const PID_MAX = 4_194_304;
const CLI_LINE = /^metro chat: [^\n]{0,300}$/;

export type ChatSignal = 'SIGTERM' | 'SIGKILL';

export type ChatSide = 'box' | 'runner';

export type ChatRuntime = 'claude' | RunnerRuntime;

export interface ChatChild {
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr: Readable;
  readonly pid?: number | undefined;
  kill(signal?: NodeJS.Signals): boolean;
  on(event: 'error', listener: (err: Error) => void): this;
  on(event: 'exit', listener: (code: number | null) => void): this;
}

export interface ChatPids {
  pid: number;
  group: number | null;
}

export interface ProcessHooks {
  line: (proc: ChatProcess, text: string) => void;
  gone: (proc: ChatProcess, code: number | null) => void;
  failed: (proc: ChatProcess) => void;
  signal: (child: ChatChild, pids: ChatPids | null, signal: ChatSignal) => void;
}

const pidOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value > 1 && value <= PID_MAX ? value : null);

export function pidsOf(value: Record<string, unknown>): ChatPids | null {
  const pid = pidOf(value.pid);
  return pid === null ? null : { pid, group: pidOf(value.group) };
}

export class ChatProcess {
  readonly turns = new Map<string, Turn>();
  readonly revisable = new Map<string, Turn>();
  readonly authors = new Map<string, string>();
  readonly outsiders = new Set<string>();
  readonly asks = new Map<string, string[]>();
  readonly stream = newId();
  readonly files = new SentFiles();
  pids: ChatPids | null = null;
  retiring = false;
  stopping: string | null = null;
  ending = false;
  exited = false;
  private drained = false;
  private code: number | null = null;
  private killing = false;
  private left = false;
  private stderr = '';
  private readonly timers: ReturnType<typeof setTimeout>[] = [];
  private queue: Promise<void> = Promise.resolve();
  private held: Record<string, unknown>[] | null = null;
  private readonly inputs = new Map<string, TurnInput>();
  private readonly anchors = new Set<string>();

  readonly tag: string;

  constructor(readonly chat: string, readonly child: ChatChild, private readonly hooks: ProcessHooks, private readonly grace: number, readonly side: ChatSide = 'box', readonly runtime: ChatRuntime = 'claude', readonly bound: string | null = null, readonly ephemeral = false) {
    this.tag = ephemeral ? 'private' : chat;
    this.wire();
  }

  get lastAsked(): string {
    return [...this.anchors].at(-1) ?? '';
  }

  wrote(input: TurnInput): void {
    const { id, author, from, goOn, run } = input;
    const after = goOn?.after ?? run?.after ?? id;
    for (const message of [id, after, ...(goOn?.answers ?? [])]) this.authors.set(message, author);
    if (from.guest === true) this.outsiders.add(author);
    this.anchors.delete(after);
    this.anchors.add(after);
    this.keepInput(input);
  }

  private keepInput(input: TurnInput): void {
    for (const known of [...this.inputs.keys()]) if (!this.turns.has(known)) this.inputs.delete(known);
    this.inputs.set(input.id, input);
  }

  withdrawable(id: string, user: string): boolean {
    const turn = this.turns.get(id);
    const input = this.inputs.get(id);
    return turn !== undefined && input !== undefined && isOwnMessage(input, user) && !turn.done && turn !== this.current && !this.ending && !this.exited;
  }

  forget(id: string): void {
    for (const known of [this.turns, this.authors, this.inputs, this.anchors]) known.delete(id);
  }

  handBack(turn: Turn): void {
    const input = this.inputs.get(turn.id);
    if (input === undefined) return;
    this.turns.delete(turn.id);
    this.turns.set(turn.id, turn);
    this.send(turnLine(input));
  }

  get open(): boolean {
    return !this.ending && !this.exited && !this.killing && !this.retiring;
  }

  get busy(): boolean {
    return [...this.turns.values()].some((turn) => turn.asked && !turn.done);
  }

  get current(): Turn | undefined {
    return [...this.turns.values()].find((turn) => turn.asked && !turn.done);
  }

  get said(): string[] {
    return this.stderr.split('\n').filter((line) => CLI_LINE.test(line)).slice(-3);
  }

  send(value: Record<string, unknown>): void {
    if (this.held !== null) this.held.push(value);
    else if (!this.ending && this.child.stdin.writable) this.child.stdin.write(chatLine(value));
  }

  sendFirst(line: Record<string, unknown> | Promise<Record<string, unknown>>, refused: (err: unknown) => void): void {
    if (!(line instanceof Promise)) {
      this.send(line);
      return;
    }
    this.held = [];
    line.then(
      (first) => {
        const rest = this.held ?? [];
        this.held = null;
        for (const value of [first, ...rest]) this.send(value);
      },
      (err: unknown) => {
        log.warn({ err: errMsg(err), chat: this.tag }, 'chat: the first message of this session could not be sent, so its messages are refused and the session ends');
        refused(err);
        this.close();
      },
    );
  }

  retire(): void {
    this.retiring = true;
    if (!this.ephemeral) log.info({ chat: this.tag, runtime: this.runtime }, 'chat: the next message of this chat runs in another runtime or on another Gemini model, so this session ends once nothing runs in it');
  }

  later(ms: number, step: () => void): void {
    this.timers.push(setTimeout(step, ms));
  }

  queued(step: () => Promise<void> | void): void {
    this.queue = this.queue.then(step).catch((err: unknown) => {
      log.warn({ err: errMsg(err), chat: this.tag }, 'chat: a line from the agent could not be applied');
    });
  }

  halt(turn: Turn): void {
    if (turn.done || this.exited) return;
    this.stopping = turn.id;
    this.send({ t: 'stop' });
    this.later(this.grace, () => {
      if (turn.done) return;
      log.warn({ chat: this.tag, turn: turn.id }, 'chat: a stopped reply did not end, so its agent session is ended');
      this.terminate();
    });
  }

  hurry(id: string, queued: boolean): boolean {
    const current = this.current;
    if (current === undefined || this.ending || this.exited) return false;
    if (queued) return this.hurryRetired(current);
    const waiting = this.turns.get(id);
    if (waiting === undefined || waiting === current || waiting.done) return false;
    this.stopping = current.id;
    this.send({ t: 'now', id });
    return true;
  }

  private hurryRetired(current: Turn): boolean {
    const open = [...this.turns.values()].filter((turn) => turn.asked && !turn.done);
    if (!this.retiring || open.length > 1) return false;
    this.halt(current);
    return true;
  }

  end(note: string | null = null): void {
    if (this.ending || this.exited) return;
    this.send({ t: 'end', ...(note === null ? {} : { note }) });
    this.close();
  }

  private close(): void {
    this.held = null;
    if (this.ending || this.exited) return;
    this.ending = true;
    this.child.stdin.end();
    this.later(this.grace, () => { this.terminate(); });
  }

  terminate(): void {
    if (this.exited || this.killing) return;
    this.killing = true;
    if (!this.ephemeral) log.info({ chat: this.tag, known: this.pids !== null }, 'chat: the agent process did not end by itself, so it is asked to end');
    this.signal('SIGTERM');
    this.timers.push(
      setInterval(() => {
        if (this.exited) return;
        log.warn({ chat: this.tag }, 'chat: the agent process did not end after SIGTERM, so it is killed');
        this.signal('SIGKILL');
      }, this.grace),
    );
  }

  clear(): void {
    for (const timer of this.timers.splice(0)) clearTimeout(timer);
  }

  private signal(signal: ChatSignal): void {
    try {
      this.hooks.signal(this.child, this.side === 'box' ? this.pids : null, signal);
    } catch (err) {
      log.warn({ err: errMsg(err), chat: this.tag, signal }, 'chat: a signal could not reach the agent process, it is still running');
    }
  }

  private wire(): void {
    const reader = new CappedLines(LINE_MAX, (line) => { this.hooks.line(this, line); }, (bytes) => {
      log.warn({ chat: this.tag, bytes }, 'chat: a line from the agent was over the limit, so it was dropped');
    });
    this.child.stdout.on('data', (chunk: Buffer) => { reader.push(chunk); });
    this.child.stdout.on('end', () => {
      reader.end();
      this.flushed();
    });
    this.child.stdout.on('error', (err) => {
      log.warn({ err: errMsg(err), chat: this.tag }, 'chat: the agent output failed');
      this.flushed();
    });
    this.child.stderr.on('data', (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk.toString('utf8')).slice(-STDERR_KEPT);
    });
    this.child.stdin.on('error', (err) => {
      log.debug({ err: errMsg(err), chat: this.tag }, 'chat: the agent input closed');
    });
    this.child.on('error', (err) => { this.failed(err); });
    this.child.on('exit', (code) => { this.exit(code); });
  }

  private failed(err: Error): void {
    if (this.child.pid !== undefined) {
      log.warn({ err: errMsg(err), chat: this.tag }, 'chat: a signal could not reach the agent process, it is still running');
      return;
    }
    log.warn({ err: errMsg(err), chat: this.tag }, 'chat: the agent process could not start');
    this.exited = true;
    this.drained = true;
    this.hooks.failed(this);
  }

  private exit(code: number | null): void {
    this.exited = true;
    this.code = code;
    streamEnded(this.stream);
    if (!this.drained) {
      this.later(this.grace, () => {
        log.warn({ chat: this.tag }, 'chat: the agent process exited but its output is still held open, so what is left of it is killed');
        this.signal('SIGKILL');
        this.flushed();
      });
    }
    this.goneWhenDone();
  }

  private flushed(): void {
    if (this.drained && this.exited) return;
    this.drained = true;
    this.goneWhenDone();
  }

  private goneWhenDone(): void {
    if (!this.exited || !this.drained || this.left) return;
    this.left = true;
    this.queued(() => {
      this.clear();
      this.hooks.gone(this, this.code);
    });
  }
}

export function haltIn(proc: ChatProcess | undefined, id: string): void {
  const turn = proc?.turns.get(id);
  if (turn !== undefined) proc?.halt(turn);
}

export function hurryIn(proc: ChatProcess | undefined, id: string, turn: Turn | undefined, queues: ChatQueues): boolean {
  if (proc === undefined || turn?.done === true) return false;
  if (turn !== undefined) return proc.hurry(turn.id, false);
  return queues.first(proc.chat)?.id === id && proc.hurry(id, true);
}

export function revisedBy(proc: ChatProcess, value: Record<string, unknown>, save: (turn: Turn) => void): void {
  const turn = typeof value.r === 'string' ? proc.revisable.get(value.r) : undefined;
  const part = chatPartOf(value.part);
  if (turn === undefined || part?.type !== 'tool' || typeof value.n !== 'number' || !turn.revise(value.n, part)) return;
  if (!turn.waitsOnWorkers) proc.revisable.delete(turn.id);
  log.info({ chat: proc.tag, turn: turn.id }, 'chat: a worker ended, so the reply that started it is saved again with its result');
  turn.redelivering();
  save(turn);
}

export const turnOf = (proc: ChatProcess, r: unknown): Turn | undefined => (typeof r === 'string' ? proc.turns.get(r) : proc.current);
