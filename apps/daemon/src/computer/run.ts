import { spawn } from 'node:child_process';
import { errMsg } from '@metro-labs/core/log';

export type Command = [string, string[]];

export class Capture {
  private readonly head: Buffer[] = [];
  private headSize = 0;
  private tail: Buffer = Buffer.alloc(0);
  private seen = 0;

  constructor(
    private readonly headMax: number,
    private readonly tailMax = 0,
  ) {}

  get total(): number {
    return this.seen;
  }

  get cut(): boolean {
    return this.seen > this.headSize + this.tail.length;
  }

  push(chunk: Buffer): void {
    this.seen += chunk.length;
    const room = this.headMax - this.headSize;
    const kept = room > 0 ? chunk.subarray(0, room) : Buffer.alloc(0);
    if (kept.length > 0) {
      this.head.push(kept);
      this.headSize += kept.length;
    }
    const rest = chunk.subarray(kept.length);
    if (rest.length === 0 || this.tailMax === 0) return;
    const joined = Buffer.concat([this.tail, rest]);
    this.tail = joined.subarray(Math.max(0, joined.length - this.tailMax));
  }

  bytes(): Buffer {
    return Buffer.concat([...this.head, this.tail]);
  }

  text(): string {
    const head = Buffer.concat(this.head).toString('utf8');
    if (!this.cut) return head + this.tail.toString('utf8');
    const dropped = this.seen - this.headSize - this.tail.length;
    const note = `\n[output cut: ${String(this.seen)} bytes in all, ${String(dropped)} left out here; the first ${String(this.headSize)} and the last ${String(this.tail.length)} are shown]\n`;
    return head + note + this.tail.toString('utf8');
  }
}

export interface RunOptions {
  timeoutMs: number;
  graceMs: number;
  out: Capture;
  err: Capture;
  input?: string;
  stop?: AbortSignal | undefined;
}

export interface Ran {
  status: number | null;
  signal: string | null;
  timedOut: boolean;
  ms: number;
  inputError?: string;
}

const DRAIN_MS = 500;

export function runBounded([cmd, argv]: Command, options: RunOptions): Promise<Ran> {
  return new Promise<Ran>((resolve, reject) => {
    const started = Date.now();
    const child = spawn(cmd, argv, { stdio: ['pipe', 'pipe', 'pipe'], cwd: '/' });
    const timers: ReturnType<typeof setTimeout>[] = [];
    let timedOut = false;
    let inputError: string | undefined;
    let done = false;
    const end = (): boolean => {
      if (done) return false;
      done = true;
      for (const timer of timers) clearTimeout(timer);
      options.stop?.removeEventListener('abort', kill);
      return true;
    };
    const finish = (status: number | null, signal: string | null): void => {
      if (end()) resolve({ status, signal, timedOut, ms: Date.now() - started, ...(inputError === undefined ? {} : { inputError }) });
    };
    const cutLoose = (status: number | null, signal: string | null): void => {
      child.stdout.destroy();
      child.stderr.destroy();
      finish(status, signal);
    };
    const kill = (): void => {
      child.kill('SIGTERM');
      timers.push(setTimeout(() => {
        child.kill('SIGKILL');
        cutLoose(null, 'SIGKILL');
      }, options.graceMs));
    };
    timers.push(setTimeout(() => {
      timedOut = true;
      kill();
    }, options.timeoutMs));
    if (options.stop?.aborted === true) kill();
    else options.stop?.addEventListener('abort', kill, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      options.out.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      options.err.push(chunk);
    });
    child.on('error', (err) => {
      if (end()) reject(err);
    });
    child.on('exit', (status, signal) => {
      timers.push(setTimeout(() => {
        cutLoose(status, signal);
      }, DRAIN_MS));
    });
    child.on('close', (status, signal) => {
      finish(status, signal);
    });
    child.stdin.on('error', (err) => {
      inputError = errMsg(err);
    });
    child.stdin.end(options.input ?? '');
  });
}
