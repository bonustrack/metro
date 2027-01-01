import { log } from '@metro-labs/core/log';
import { CHAT_PARTS_MAX, type ApprovalPart } from '@metro-labs/core/chat';
import { answersTo, QUESTION_TOOL, type ChatAnswers, type ChatDecision, type ChatQuestion } from '@metro-labs/core/chat-question';
import { newId } from '@metro-labs/core/ids';
import type { TurnInput } from './queue.js';
import { applyTurnEvent, type ChatPart, type ChatReply, type ReplyState, type ToolPart, type TurnEvent } from '@metro-labs/core/chat';

const EVENTS_KEPT = 4_000;
const GATHER_MS = 40;

export type Delivery = 'pending' | 'saved' | 'failed';

export type TurnKind = 'reply' | 'post' | 'run';

export interface TurnView {
  seq: number;
  delivery: Delivery;
  events: TurnEvent[];
  parts: ChatPart[] | null;
  done: boolean;
  state: ReplyState | null;
  error: string | null;
  answers: string[];
  tokens?: number;
}

export const NOT_STARTED: TurnView = { seq: 0, delivery: 'pending', events: [], parts: null, done: false, state: null, error: null, answers: [] };

export class Turn {
  private readonly pollSlots: number[] = [];
  private pendingPoll?: { id: string; settle: (decision: ChatDecision) => void };

  poll(id: string, questions: ChatQuestion[], now: () => number): Promise<ChatAnswers | null> {
    if (this.done || this.pendingPoll || this.parts.length >= CHAT_PARTS_MAX) return Promise.resolve(null);
    const slot = this.parts.length;
    this.pollSlots.push(slot);
    const part: ApprovalPart = { type: 'approval', id, questions, tool: QUESTION_TOOL, input: '', state: 'waiting' };
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.answerPoll(id, { allow: false }), 30 * 60_000);
      this.pendingPoll = { id, settle: (decision) => {
        clearTimeout(timer);
        delete this.pendingPoll;
        const answers = decision.allow ? answersTo(questions, decision.answers ?? null) : null;
        this.record({ t: 'part', n: slot, part: answers ? { ...part, state: 'allowed', answers } : { ...part, state: 'denied' } }, now());
        resolve(answers);
      } };
      this.record({ t: 'part', n: slot, part }, now());
    });
  }

  answerPoll(id: string, decision: ChatDecision): boolean {
    if (this.pendingPoll?.id !== id) return false;
    this.pendingPoll.settle(decision);
    return true;
  }

  private runnerSlot(index: number): number {
    return this.pollSlots.reduce((slot, poll) => slot >= poll ? slot + 1 : slot, index);
  }
  private parts: ChatPart[] = [];
  private events: TurnEvent[] = [];
  private base = 0;
  private result: { state: ReplyState; error: string | null } | null = null;
  private tokens: number | undefined = undefined;
  private readonly waiters = new Set<() => void>();
  private readonly covered: string[];
  endedAt: number | null = null;
  settledAt: number | null = null;
  delivery: Delivery = 'pending';

  constructor(
    readonly id: string,
    readonly chat: string,
    readonly startedAt: number,
    answers: readonly string[] = [id],
    readonly kind: TurnKind = 'reply',
    readonly after = '',
    readonly asked = kind !== 'post',
    readonly covers: readonly string[] = answers,
  ) {
    this.covered = [...answers];
  }

  get answers(): string[] {
    return [...this.covered];
  }

  revise(index: number, part: ToolPart): boolean {
    const n = this.runnerSlot(index);
    const current = this.parts[n];
    if (current?.type !== 'tool' || current.id !== part.id) return false;
    this.parts = this.parts.map((kept, i) => (i === n ? part : kept));
    return true;
  }

  get waitsOnWorkers(): boolean {
    return this.parts.some((part) => part.type === 'tool' && (part.name === 'Agent' || part.name === 'Task') && part.result === null);
  }

  cover(ids: readonly string[]): void {
    this.covered.push(...ids.filter((id) => !this.covered.includes(id)));
    this.wake();
  }

  get seq(): number {
    return this.base + this.events.length;
  }

  get done(): boolean {
    return this.result !== null;
  }

  get empty(): boolean {
    return this.parts.length === 0;
  }

  apply(event: TurnEvent, now: number): void {
    this.record(event.t === 'done' ? event : { ...event, n: this.runnerSlot(event.n) }, now);
  }

  private record(event: TurnEvent, now: number): void {
    if (this.result !== null) return;
    if (event.t === 'done') {
      this.finish(event.state, event.error, now, event.tokens);
      return;
    }
    this.parts = applyTurnEvent(this.parts, event);
    this.events.push(event);
    if (this.events.length > EVENTS_KEPT) {
      const dropped = this.events.length - EVENTS_KEPT;
      this.events = this.events.slice(dropped);
      this.base += dropped;
    }
    this.wake();
  }

  finish(state: ReplyState, error: string | null, now: number, tokens?: number): void {
    if (this.result !== null) return;
    this.pendingPoll?.settle({ allow: false });
    this.result = { state, error };
    this.tokens = tokens;
    this.endedAt = now;
    this.events.push({ t: 'done', state, error });
    this.wake();
  }

  delivered(saved: boolean, now: number): void {
    this.delivery = saved ? 'saved' : 'failed';
    this.settledAt = now;
    this.wake();
  }

  redelivering(): void {
    this.delivery = 'pending';
    this.settledAt = null;
    this.wake();
  }

  reply(): ChatReply {
    return { parts: this.parts.map(settledPart), state: this.result?.state ?? 'error', error: this.result?.error ?? null, ms: Math.max(0, (this.endedAt ?? this.startedAt) - this.startedAt), ...(this.tokens === undefined ? {} : { tokens: this.tokens }) };
  }

  view(after: number): TurnView {
    const snapshot = after < this.base || after > this.seq;
    return {
      seq: this.seq,
      delivery: this.delivery,
      events: snapshot ? [] : this.events.slice(after - this.base),
      parts: snapshot ? [...this.parts] : null,
      done: this.result !== null,
      state: this.result?.state ?? null,
      error: this.result?.error ?? null,
      answers: this.answers,
      ...(this.tokens === undefined ? {} : { tokens: this.tokens }),
    };
  }

  nudge(): void {
    this.wake();
  }

  async changed(after: number, waitMs: number): Promise<void> {
    if (this.seq !== after || (this.result !== null && this.delivery !== 'pending')) return;
    await new Promise<void>((resolve) => {
      let gather: ReturnType<typeof setTimeout> | undefined;
      const finish = (): void => {
        clearTimeout(timer);
        clearTimeout(gather);
        this.waiters.delete(wake);
        resolve();
      };
      const wake = (): void => {
        clearTimeout(timer);
        gather = setTimeout(finish, GATHER_MS);
      };
      const timer = setTimeout(finish, waitMs);
      this.waiters.add(wake);
    });
  }

  private wake(): void {
    const waiting = [...this.waiters];
    this.waiters.clear();
    for (const wake of waiting) wake();
  }
}

function settledPart(part: ChatPart): ChatPart {
  return part.type === 'approval' && part.state === 'waiting' ? { ...part, state: 'denied' } : part;
}

export function turnFor(input: TurnInput, now: number): Turn {
  const { id, chat, goOn, run } = input;
  if (run !== undefined) return new Turn(id, chat, now, [id], 'run', run.after, true, []);
  if (goOn === undefined) return new Turn(id, chat, now, [id]);
  return goOn.post ? new Turn(id, chat, now, [id], 'post', goOn.after, true, goOn.covers) : new Turn(id, chat, now, goOn.answers, 'reply', '', true, goOn.covers);
}

export function notePost(chat: string, after: string, text: string, now: number): Turn {
  const turn = new Turn(newId(), chat, now, [], 'post', after);
  turn.apply({ t: 'part', n: 0, part: { type: 'text', text } }, now);
  turn.finish('done', null, now);
  return turn;
}

export function coverStopped(chat: string, ids: readonly string[], running: Turn | undefined, turns: Map<string, Turn>, now: number): Turn | null {
  const last = ids.at(-1);
  if (last === undefined) return null;
  log.info({ chat, dropped: ids.length }, 'chat: a stop dropped the messages waiting in this chat, and the stopped reply answers them');
  if (running?.done === false && running.kind !== 'run') {
    running.cover(ids);
    for (const id of ids) turns.set(id, running);
    return null;
  }
  const stopped = new Turn(last, chat, now, ids);
  stopped.finish('stopped', null, now);
  for (const id of ids) turns.set(id, stopped);
  return stopped;
}
