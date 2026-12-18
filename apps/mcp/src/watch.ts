import { log } from '@metro-labs/core/log';
import { failureText } from '@metro-labs/connectors/db/errors';

export const WATCH_TICK_MS = 1000;
export const WATCH_BATCH = 500;

export interface Watched {
  agent: string;
  owner: string;
}

export type DueCheck = (boxes: readonly Watched[], now: number) => Promise<readonly Watched[]>;

interface Box {
  owner: string;
  ticked: number;
  wakes: Set<(woke: boolean) => void>;
}

export class Watch {
  private readonly boxes = new Map<string, Box>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private quiet = false;

  constructor(
    private readonly what: string,
    private readonly due: DueCheck,
    private readonly tickMs: number,
    private readonly now: () => number,
  ) {}

  wait(box: Watched, signal: AbortSignal, ticked = true): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false);
    return new Promise((resolve) => {
      const entry = this.entryOf(box);
      if (ticked) entry.ticked += 1;
      const done = (woke: boolean): void => {
        signal.removeEventListener('abort', ended);
        entry.wakes.delete(done);
        if (ticked) entry.ticked -= 1;
        if (entry.wakes.size === 0 && this.boxes.get(box.agent) === entry) this.boxes.delete(box.agent);
        resolve(woke);
      };
      const ended = (): void => {
        done(false);
      };
      signal.addEventListener('abort', ended, { once: true });
      entry.wakes.add(done);
      this.schedule();
    });
  }

  notify(agent: string): void {
    for (const done of [...(this.boxes.get(agent)?.wakes ?? [])]) done(true);
  }

  waiting(): number {
    return this.boxes.size;
  }

  private entryOf(box: Watched): Box {
    const known = this.boxes.get(box.agent);
    if (known !== undefined) {
      known.owner = box.owner;
      return known;
    }
    const entry: Box = { owner: box.owner, ticked: 0, wakes: new Set() };
    this.boxes.set(box.agent, entry);
    return entry;
  }

  private polled(): Watched[] {
    return [...this.boxes].filter(([, entry]) => entry.ticked > 0).map(([agent, entry]) => ({ agent, owner: entry.owner }));
  }

  private schedule(): void {
    if (this.timer !== null || this.polled().length === 0) return;
    this.timer = setTimeout(() => {
      this.tick().catch((err: unknown) => {
        log.warn({ err: failureText(err) }, `mcp: the ${this.what} watch stopped a tick`);
      });
    }, this.tickMs);
    this.timer.unref();
  }

  private async tick(): Promise<void> {
    try {
      const boxes = this.polled();
      for (let at = 0; at < boxes.length; at += WATCH_BATCH) this.wake(await this.checked(boxes.slice(at, at + WATCH_BATCH)));
    } finally {
      this.timer = null;
      this.schedule();
    }
  }

  private wake(found: readonly Watched[]): void {
    for (const box of found) if (this.boxes.get(box.agent)?.owner === box.owner) this.notify(box.agent);
  }

  private async checked(boxes: readonly Watched[]): Promise<readonly Watched[]> {
    try {
      const found = await this.due(boxes, this.now());
      this.quiet = false;
      return found;
    } catch (err) {
      if (!this.quiet) log.warn({ err: failureText(err) }, `mcp: the ${this.what} watch could not read the database, later failures stay quiet until one works`);
      this.quiet = true;
      return [];
    }
  }
}
