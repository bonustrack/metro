import { log } from '@metro-labs/core/log';
import type { ChatProcess, ChatSide } from './process.js';
import type { TurnInput } from './queue.js';
import type { Turn } from './turn.js';

export const KEPT_MAX = 2;
export const RUNNER_KEPT_MAX = 6;
export const RUNNER_LIVE_MAX = 9;
const KEEP_MS = 10 * 60_000;
const RUNNER_KEEP_MS = 60 * 60_000;
const TAKE_MS = 15_000;

export interface KeptDeps {
  now: () => number;
  setup?: () => string;
  keepMs?: number;
  runnerKeepMs?: number;
  takeMs?: number;
}

interface KeptHooks {
  quiet: (proc: ChatProcess) => boolean;
  untaken: (proc: ChatProcess, turn: Turn) => void;
  ageMax: number;
}

interface Held {
  setup: string;
  since: number;
  fit: string;
  acks: boolean;
  retired: boolean;
  keptAt: number | null;
  timer: ReturnType<typeof setTimeout> | null;
}

const fitOf = ({ author, from, effort, model }: TurnInput): string =>
  JSON.stringify([author, from.name, from.email, from.admin === true, from.guest === true, effort ?? null, model?.connection ?? null, model?.model ?? null]);

export class KeptChats {
  private readonly held = new Map<ChatProcess, Held>();
  private readonly takes = new Map<string, { proc: ChatProcess; timer: ReturnType<typeof setTimeout> }>();

  constructor(private readonly deps: KeptDeps, private readonly hooks: KeptHooks) {}

  private keepMsOf(side: ChatSide): number {
    return side === 'runner' ? (this.deps.runnerKeepMs ?? RUNNER_KEEP_MS) : (this.deps.keepMs ?? KEEP_MS);
  }

  private setup(): string {
    return this.deps.setup?.() ?? '';
  }

  room(procs: Iterable<ChatProcess>, max: number, side: ChatSide = 'box'): boolean {
    const live = side === 'runner' ? RUNNER_LIVE_MAX : max;
    return [...procs].filter((proc) => proc.side === side && this.held.get(proc)?.retired !== true).length < live || this.evict(side);
  }

  handed(proc: ChatProcess, input: TurnInput): void {
    const held = this.held.get(proc) ?? this.launched(proc);
    this.release(held);
    held.fit = fitOf(input);
    if (!held.acks) return;
    const timer = setTimeout(() => { this.untaken(proc, input.id); }, this.deps.takeMs ?? TAKE_MS);
    this.takes.set(input.id, { proc, timer });
  }

  took(proc: ChatProcess, turn: unknown): void {
    const held = this.held.get(proc);
    if (held !== undefined) held.acks = true;
    if (typeof turn !== 'string') return;
    const take = this.takes.get(turn);
    if (take?.proc !== proc) return;
    clearTimeout(take.timer);
    this.takes.delete(turn);
  }

  keep(proc: ChatProcess): boolean {
    const held = this.held.get(proc);
    const keepMs = this.keepMsOf(proc.side);
    if (held === undefined || !held.acks || held.retired || keepMs <= 0 || this.deps.now() - held.since + keepMs > this.hooks.ageMax) return false;
    this.release(held);
    held.keptAt = this.deps.now();
    held.timer = setTimeout(() => { this.expire(proc); }, keepMs);
    if (!proc.ephemeral) log.info({ chat: proc.tag, side: proc.side }, "chat: nothing runs in this chat any more, so its agent session is kept for the chat's next message");
    while (this.kept(proc.side).length > (proc.side === 'runner' ? RUNNER_KEPT_MAX : KEPT_MAX)) this.evict(proc.side);
    return true;
  }

  endIfUnfit(proc: ChatProcess | undefined, input: TurnInput): void {
    const held = proc === undefined ? undefined : this.held.get(proc);
    if (proc === undefined || held === undefined || held.keptAt === null || !this.hooks.quiet(proc)) return;
    if (held.fit !== fitOf(input)) this.retire(proc, held, 'chat: the next message comes from another person or asks for another model or effort, so the kept session ends and a new one answers it');
    else if (held.setup !== this.setup()) this.retire(proc, held, "chat: the agent's model, permissions or instructions changed, so the kept session ends and a new one answers the next message");
  }

  gone(proc: ChatProcess): void {
    const held = this.held.get(proc);
    if (held !== undefined) this.release(held);
    this.held.delete(proc);
    for (const [turn, take] of this.takes) {
      if (take.proc !== proc) continue;
      clearTimeout(take.timer);
      this.takes.delete(turn);
    }
  }

  private launched(proc: ChatProcess): Held {
    const held: Held = { setup: this.setup(), since: this.deps.now(), fit: '', acks: false, retired: false, keptAt: null, timer: null };
    this.held.set(proc, held);
    return held;
  }

  private untaken(proc: ChatProcess, id: string): void {
    this.takes.delete(id);
    const turn = proc.turns.get(id);
    if (turn === undefined || turn.done) return;
    log.warn({ chat: proc.tag, turn: id }, 'chat: the agent session did not take this message, so its reply ends with an error and the session is ended');
    this.hooks.untaken(proc, turn);
    proc.terminate();
  }

  private kept(side: ChatSide): [ChatProcess, Held][] {
    return [...this.held].filter(([proc, held]) => proc.side === side && held.keptAt !== null && !held.retired && proc.open && this.hooks.quiet(proc)).sort(([, a], [, b]) => (a.keptAt ?? 0) - (b.keptAt ?? 0));
  }

  private evict(side: ChatSide): boolean {
    const oldest = this.kept(side)[0];
    if (oldest === undefined) return false;
    this.retire(oldest[0], oldest[1], 'chat: the kept session of the chat answered longest ago ends to make room');
    return true;
  }

  private expire(proc: ChatProcess): void {
    const held = this.held.get(proc);
    if (held === undefined) return;
    held.timer = null;
    held.keptAt = null;
    if (this.hooks.quiet(proc)) this.retire(proc, held, 'chat: no message came while the session of this chat was kept, so it ends');
  }

  private retire(proc: ChatProcess, held: Held, why: string): void {
    this.release(held);
    held.retired = true;
    if (!proc.ephemeral) log.info({ chat: proc.tag }, why);
    proc.end();
  }

  private release(held: Held): void {
    if (held.timer !== null) clearTimeout(held.timer);
    held.timer = null;
    held.keptAt = null;
  }
}
