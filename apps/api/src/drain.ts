import type { Server, ServerResponse } from 'node:http';
import { log } from '@metro-labs/core/log';

const NOTICE_MS = 7_000;
const FINISH_MS = 10_000;
const SWEEP_MS = 100;

export interface DrainTimes {
  noticeMs: number;
  finishMs: number;
}

export class Drain {
  private on = false;
  private running = 0;

  constructor(private readonly server: Server, private readonly exit: (code: number) => void, private readonly ending: () => void, private readonly times: DrainTimes = { noticeMs: NOTICE_MS, finishMs: FINISH_MS }) {}

  get draining(): boolean {
    return this.on;
  }

  track(res: ServerResponse): void {
    this.running += 1;
    let done = false;
    const settle = (): void => {
      if (done) return;
      done = true;
      this.running -= 1;
    };
    res.once('finish', settle);
    res.once('close', settle);
  }

  start(): void {
    if (this.on) return;
    this.on = true;
    log.info({ noticeMs: this.times.noticeMs }, 'api: asked to stop, so /health answers 503 until the proxy sends new requests to the other copy, and the requests already here finish');
    setTimeout(() => { this.close(); }, this.times.noticeMs);
  }

  private close(): void {
    this.ending();
    this.server.close();
    const closedAt = Date.now();
    const sweep = setInterval(() => {
      this.server.closeIdleConnections();
      const late = Date.now() - closedAt >= this.times.finishMs;
      if (this.running > 0 && !late) return;
      clearInterval(sweep);
      if (this.running > 0) log.warn({ running: this.running, finishMs: this.times.finishMs }, 'api: some requests were still running when this copy had to stop');
      else log.info({}, 'api: every request finished, so this copy stops');
      this.exit(0);
    }, SWEEP_MS);
  }
}
