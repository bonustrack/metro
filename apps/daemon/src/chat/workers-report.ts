import { errMsg, log } from '@metro-labs/core/log';

export const WORKERS_REFRESH_MS = 5 * 60_000;

export type ReportWorkers = (chat: string, running: boolean) => Promise<void>;

export class WorkersReport {
  private readonly running = new Set<string>();
  private readonly sending = new Map<string, Promise<void>>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly report: ReportWorkers,
    private readonly refreshMs = WORKERS_REFRESH_MS,
  ) {}

  readonly note = (chat: string, running: boolean): void => {
    if (running === this.running.has(chat)) return;
    if (running) this.running.add(chat);
    else this.running.delete(chat);
    this.send(chat, running);
    this.keepTimer();
  };

  private keepTimer(): void {
    if (this.running.size > 0 && this.timer === null) {
      this.timer = setInterval(() => {
        for (const chat of this.running) this.send(chat, true);
      }, this.refreshMs);
      this.timer.unref();
    } else if (this.running.size === 0 && this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private send(chat: string, running: boolean): void {
    const sent: Promise<void> = (this.sending.get(chat) ?? Promise.resolve())
      .then(() => this.report(chat, running))
      .catch((err: unknown) => {
        log.warn({ chat, running, err: errMsg(err) }, 'chat: metro.box did not take whether workers run in a chat');
      })
      .then(() => {
        if (this.sending.get(chat) === sent) this.sending.delete(chat);
      });
    this.sending.set(chat, sent);
  }
}
