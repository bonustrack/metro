export interface SessionTiming {
  quietMs: number;
  noticeMs: number;
  workerMaxMs: number;
}

const TIMING: SessionTiming = { quietMs: 5_000, noticeMs: 30_000, workerMaxMs: 2 * 60 * 60_000 };

interface TimerHooks {
  quiet: () => void;
  overtime: (task: string, note: string) => void;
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
  private quiet: ReturnType<typeof setTimeout> | null = null;
  private owed = false;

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

  clear(): void {
    this.active();
    for (const task of [...this.caps.keys()]) this.ended(task);
  }
}
