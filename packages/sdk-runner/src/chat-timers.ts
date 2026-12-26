export interface SessionTiming {
  quietMs: number;
  noticeMs: number;
  workerMaxMs: number;
  shellMaxMs: number;
}

const TIMING: SessionTiming = { quietMs: 5_000, noticeMs: 30_000, workerMaxMs: 8 * 60 * 60_000, shellMaxMs: 4 * 60 * 60_000 };

interface TimerHooks {
  quiet: () => void;
  overtime: (task: string, note: string) => void;
  shells: (count: number) => void;
}

const unit = (value: number, word: string): string => `${String(value)} ${word}${value === 1 ? '' : 's'}`;

const hours = (ms: number): string => {
  const value = Math.round((ms / 3_600_000) * 10) / 10;
  return value >= 1 ? unit(value, 'hour') : unit(Math.max(1, Math.round(ms / 60_000)), 'minute');
};

export const overtimeNote = (description: string, ms: number): string =>
  `Metro stopped the worker "${description}" after ${hours(ms)}, the most a worker can run in a chat. Its work is not finished.`;

export class SessionTimers {
  private readonly timing: SessionTiming;
  private readonly caps = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly shells = new Map<string, ReturnType<typeof setTimeout> | null>();
  private quiet: ReturnType<typeof setTimeout> | null = null;
  private owed = false;
  private held = 0;

  constructor(timing: Partial<SessionTiming> | undefined, private readonly hooks: TimerHooks) {
    this.timing = { ...TIMING, ...timing };
  }

  active(): void {
    if (this.quiet !== null) clearTimeout(this.quiet);
    this.quiet = null;
  }

  notice(): void {
    this.owed = true;
  }

  started(): void {
    this.owed = false;
  }

  settle(): void {
    this.active();
    this.quiet = setTimeout(() => {
      this.quiet = null;
      this.hooks.quiet();
    }, this.owed ? this.timing.noticeMs : this.timing.quietMs);
  }

  track(running: readonly string[], describe: (task: string) => string): void {
    for (const task of running) {
      if (this.caps.has(task)) continue;
      this.caps.set(task, setTimeout(() => {
        this.caps.delete(task);
        this.hooks.overtime(task, overtimeNote(describe(task), this.timing.workerMaxMs));
      }, this.timing.workerMaxMs));
    }
    for (const task of [...this.caps.keys()]) if (!running.includes(task)) this.ended(task);
  }

  ended(task: string): void {
    const timer = this.caps.get(task);
    if (timer !== undefined) clearTimeout(timer);
    this.caps.delete(task);
  }

  hold(shells: readonly string[]): boolean {
    for (const shell of shells) {
      if (this.shells.has(shell)) continue;
      this.shells.set(shell, setTimeout(() => {
        this.shells.set(shell, null);
        this.settle();
      }, this.timing.shellMaxMs));
    }
    for (const shell of [...this.shells.keys()]) if (!shells.includes(shell)) this.release(shell);
    const held = [...this.shells.values()].filter((timer) => timer !== null).length;
    if (held !== this.held) this.hooks.shells(held);
    this.held = held;
    return held > 0;
  }

  private release(shell: string): void {
    const timer = this.shells.get(shell);
    if (timer !== undefined && timer !== null) clearTimeout(timer);
    this.shells.delete(shell);
  }

  clear(): void {
    this.active();
    for (const shell of [...this.shells.keys()]) this.release(shell);
    for (const task of [...this.caps.keys()]) this.ended(task);
  }
}
