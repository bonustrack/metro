import { GAVE_UP, GoOn } from './go-on.js';
import type { ChatProcess } from './process.js';
import type { RunTurn, TurnInput } from './queue.js';
import type { ChatRunnerDeps } from './runner-deps.js';
import { notePost, type Turn } from './turn.js';
import { Unfinished } from './unfinished.js';

export class WorkLeft {
  private readonly left: Unfinished;
  private readonly goOn: GoOn;

  constructor(private readonly deps: ChatRunnerDeps, route: (input: TurnInput) => void, save: (turn: Turn) => void) {
    this.left = new Unfinished(deps.unfinished ?? null);
    this.goOn = new GoOn(this.left, {
      load: (chat) => deps.sessions.load(chat),
      route: (input) => {
        deps.pool?.().follow({ ...input, id: input.goOn?.after ?? input.id });
        route(input);
      },
      gaveUp: (chat, after) => { save(notePost(chat, after, GAVE_UP, deps.now())); },
      now: deps.now,
      ...(deps.goOnMs === undefined ? {} : { firstMs: deps.goOnMs, againMs: deps.goOnMs }),
    });
  }

  restore(): void {
    this.goOn.restore();
  }

  close(forget: boolean): void {
    this.goOn.close(forget);
  }

  wrote(chat: string): void {
    this.goOn.wrote(chat);
  }

  took(input: TurnInput): void {
    this.left.took(input);
    this.deps.pool?.().follow(input);
  }

  chatOf(id: string): string | null {
    return this.left.chatOf(id);
  }

  withdrawn(chat: string, id: string): string | undefined {
    this.left.withdrawn(chat, id);
    return this.deps.pool?.().withdrawn(chat, id);
  }

  heard(input: RunTurn): void {
    this.deps.pool?.().follow({ ...input, id: input.run.after });
  }

  private ran({ chat, author, from, run }: RunTurn): void {
    this.left.took({ id: run.after, chat, author, from, prompt: '' });
    this.left.answered(chat, [run.after]);
  }

  working(chat: string, busy: boolean): void {
    if (busy) this.left.working(chat);
  }

  later(chat: string): void {
    this.goOn.later(chat);
  }

  forget(chat: string): void {
    this.goOn.forget(chat);
  }

  gone(chat: string): void {
    this.forget(chat);
    this.deps.pool?.().forget(chat);
  }

  stopped(chat: string, current: Turn | undefined, waiting: readonly string[], working: boolean): void {
    this.left.answered(chat, [...(current?.covers ?? []), ...waiting]);
    if (!working) this.left.drop(chat);
  }

  quiet(chat: string): void {
    if (!this.goOn.waits(chat)) this.left.drop(chat);
  }

  ended(proc: ChatProcess, turn: Turn, cut: boolean, heard?: RunTurn): void {
    if (heard !== undefined && !cut) this.ran(heard);
    if (turn.asked && turn.kind !== 'run') this.answered(proc, turn, cut);
  }

  private answered(proc: ChatProcess, turn: Turn, cut: boolean): void {
    this.deps.pool?.().reported(turn.id, cut);
    const failed = turn.reply().state === 'error';
    if (proc.stopping === turn.id || (!cut && !failed)) this.left.answered(proc.chat, turn.covers);
    else this.left.told(proc.chat, turn.covers, cut ? 'cut' : 'failed');
    if (failed && !cut) this.goOn.later(proc.chat);
  }
}
