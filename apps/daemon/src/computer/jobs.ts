import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { errMsg, log } from '@metro-labs/core/log';
import { Capture, type Command } from './run.js';

export const JOBS_LIVE_MAX = 8;
export const JOBS_KEPT_MAX = 32;
export const JOB_HEAD = 20_000;
export const JOB_TAIL = 10_000;
const DRAIN_MS = 500;
const STOP_GRACE_MS = 5_000;

interface Ended {
  status: number | null;
  signal: string | null;
  failed?: string;
}

interface Job {
  id: string;
  child: ChildProcessWithoutNullStreams;
  pending: Capture;
  startedAt: number;
  ended: Ended | null;
  endedAt: number | null;
  stopped: boolean;
  done: Promise<void>;
}

export interface JobState {
  id: string;
  running: boolean;
  ms: number;
  output: string;
  ended: Ended | null;
  stopped: boolean;
}

async function within(done: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([done, new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); })]);
  clearTimeout(timer);
}

export class Jobs {
  private seq = 0;
  private readonly all = new Map<string, Job>();

  constructor(private readonly now: () => number = Date.now) {}

  get live(): number {
    return [...this.all.values()].filter((job) => job.ended === null).length;
  }

  start(command: Command): string | null {
    if (this.live >= JOBS_LIVE_MAX) return null;
    this.seq += 1;
    const id = `job-${String(this.seq)}`;
    const child = spawn(command[0], command[1], { stdio: ['pipe', 'pipe', 'pipe'], cwd: '/' });
    const job: Job = { id, child, pending: new Capture(JOB_HEAD, JOB_TAIL), startedAt: this.now(), ended: null, endedAt: null, stopped: false, done: Promise.resolve() };
    job.done = this.watch(job);
    child.stdin.on('error', (err) => {
      log.debug({ job: id, err: errMsg(err) }, 'computer: a background job closed its input early');
    });
    child.stdin.end();
    this.all.set(id, job);
    this.forgetOld();
    return id;
  }

  read(id: string): JobState | null {
    const job = this.all.get(id);
    if (job === undefined) return null;
    const output = job.pending.total === 0 ? '' : job.pending.text();
    job.pending = new Capture(JOB_HEAD, JOB_TAIL);
    return { id, running: job.ended === null, ms: (job.endedAt ?? this.now()) - job.startedAt, output, ended: job.ended, stopped: job.stopped };
  }

  async kill(id: string): Promise<JobState | null> {
    const job = this.all.get(id);
    if (job === undefined) return null;
    if (job.ended === null) {
      job.stopped = true;
      job.child.kill('SIGTERM');
      const late = setTimeout(() => {
        job.child.kill('SIGKILL');
      }, STOP_GRACE_MS);
      await within(job.done, STOP_GRACE_MS + DRAIN_MS * 2);
      clearTimeout(late);
    }
    return this.read(id);
  }

  stopAll(): void {
    for (const job of this.all.values()) {
      if (job.ended !== null) continue;
      job.stopped = true;
      job.child.kill('SIGTERM');
      setTimeout(() => {
        if (job.ended === null) job.child.kill('SIGKILL');
      }, STOP_GRACE_MS).unref();
    }
  }

  private watch(job: Job): Promise<void> {
    return new Promise<void>((resolve) => {
      const end = (ended: Ended): void => {
        if (job.ended !== null) return;
        job.ended = ended;
        job.endedAt = this.now();
        resolve();
      };
      job.child.stdout.on('data', (chunk: Buffer) => {
        job.pending.push(chunk);
      });
      job.child.stderr.on('data', (chunk: Buffer) => {
        job.pending.push(chunk);
      });
      job.child.on('error', (err) => {
        end({ status: null, signal: null, failed: errMsg(err) });
      });
      job.child.on('exit', (status, signal) => {
        setTimeout(() => {
          job.child.stdout.destroy();
          job.child.stderr.destroy();
          end({ status, signal });
        }, DRAIN_MS).unref();
      });
      job.child.on('close', (status, signal) => {
        end({ status, signal });
      });
    });
  }

  private forgetOld(): void {
    const ended = [...this.all.values()].filter((job) => job.ended !== null);
    for (const job of ended.slice(0, Math.max(0, this.all.size - JOBS_KEPT_MAX))) this.all.delete(job.id);
  }
}
