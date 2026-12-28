import { clip, turnEventOf, type ChatEffort, type ChatReply, type ChatSender } from '@metro-labs/core/chat';
import { jobLine, type JobEnd } from '@metro-labs/core/chat-job';
import { newId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { noteAsked, type NoteAsked } from './askers.js';
import { parsedLine } from './lines.js';
import type { LiveWorker } from './live.js';
import { ChatProcess, type ChatChild, type ChatPids, type ChatSignal } from './process.js';
import { Turn } from './turn.js';
import { GRACE_MS, TURN_MAX_MS } from './turn-limits.js';
import type { PoolWorker } from './worker-store.js';

export const METRO: ChatSender = { name: 'Metro', email: null };

export interface RunHooks {
  signal: (child: ChatChild, pids: ChatPids | null, signal: ChatSignal) => void;
  asked?: NoteAsked;
  session: (run: WorkerRun, id: string) => void;
  changed: (run: WorkerRun) => void;
  over: (run: WorkerRun, reply: ChatReply) => void;
  cut: (run: WorkerRun) => void;
  now: () => number;
  graceMs?: number;
  maxMs?: number;
}

export class WorkerRun {
  readonly turn: Turn;
  readonly proc: ChatProcess;
  private settled = false;

  constructor(readonly worker: PoolWorker, child: ChatChild, private readonly hooks: RunHooks) {
    this.turn = new Turn(newId(), worker.id, hooks.now());
    this.proc = new ChatProcess(worker.id, child, {
      line: (_, text) => { this.line(text); },
      gone: () => { this.gone(); },
      failed: () => { this.gone(); },
      signal: hooks.signal,
    }, hooks.graceMs ?? GRACE_MS, 'runner', worker.start.runtime);
    this.proc.turns.set(this.turn.id, this.turn);
    this.proc.wrote({ id: this.turn.id, chat: worker.id, author: worker.author, from: METRO, prompt: '' });
  }

  begin(prompt: string, effort: ChatEffort | null): void {
    const { id, session } = this.worker;
    this.proc.send({ t: 'turn', id: this.turn.id, chat: id, prompt, resume: session, stream: this.proc.stream, ...(effort === null ? {} : { effort }) });
    this.proc.later(this.hooks.maxMs ?? TURN_MAX_MS, () => { this.proc.halt(this.turn); });
  }

  stop(): void {
    this.proc.halt(this.turn);
  }

  job(end: JobEnd): void {
    this.proc.send(jobLine(end));
  }

  live(): LiveWorker {
    const parts = this.turn.reply().parts;
    const tools = parts.filter((part) => part.type === 'tool');
    const now = tools.at(-1);
    const thought = parts.at(-1);
    return {
      id: this.worker.id, worker: this.worker.id, since: this.worker.startedAt,
      ...(tools.length === 0 ? {} : { steps: tools.length }),
      ...(now === undefined || now.result !== null ? {} : { now: now.name }),
      ...(thought?.type === 'text' && thought.text.trim() !== '' ? { thought: clip(thought.text.trim(), 200) } : {}),
    };
  }

  private line(text: string): void {
    const value = parsedLine(this.proc.tag, text);
    if (!isRecord(value)) return;
    if (value.t === 'call' || value.t === 'ask') noteAsked(this.proc, value, this.hooks.asked);
    else if (value.t === 'session' && typeof value.id === 'string') this.hooks.session(this, value.id);
    else this.event(value);
  }

  private event(value: Record<string, unknown>): void {
    const event = turnEventOf(value);
    if (event === null || this.settled || (typeof value.r === 'string' && value.r !== this.turn.id)) return;
    this.turn.apply(event, this.hooks.now());
    if (!this.turn.done) {
      this.hooks.changed(this);
      return;
    }
    this.settled = true;
    this.proc.end();
    this.hooks.over(this, this.turn.reply());
  }

  private gone(): void {
    if (this.settled) return;
    this.settled = true;
    this.turn.finish(this.proc.stopping === null ? 'error' : 'stopped', null, this.hooks.now());
    if (this.proc.stopping === null) this.hooks.cut(this);
    else this.hooks.over(this, this.turn.reply());
  }
}
