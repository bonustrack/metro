import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';

const STDERR_KEPT = 2_000;
const SAID_MAX = 300;
const NOT_ANSWERED = -32601;

type Params = Record<string, unknown>;

export interface AcpHandlers {
  update(params: Params): void;
  request(method: string, params: Params): Params | null;
  exited(code: number | null, said: string): void;
}

interface Waiter {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

export class Acp {
  private next = 1;
  private readonly waiting = new Map<number, Waiter>();
  private stderr = '';
  private gone = false;

  constructor(private readonly child: ChildProcessWithoutNullStreams, private readonly handlers: AcpHandlers) {
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => { this.line(line); });
    child.stderr.on('data', (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk.toString('utf8')).slice(-STDERR_KEPT);
    });
    child.stdin.on('error', (err) => { log.debug({ err: errMsg(err) }, 'agy: its input closed'); });
    child.on('error', (err) => { this.end(null, `agy could not start (${errMsg(err)})`); });
    child.on('close', (code) => { this.end(code, this.lastSaid()); });
  }

  readonly alive = (): boolean => !this.gone;

  kill(signal: NodeJS.Signals): void {
    if (!this.gone) this.child.kill(signal);
  }

  call(method: string, params: Params, ms?: number): Promise<unknown> {
    if (this.gone) return Promise.reject(new Error('agy is not running'));
    const id = this.next;
    this.next += 1;
    return new Promise((resolve, reject) => {
      const timer = ms === undefined ? null : setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`agy did not answer ${method} in ${String(Math.round(ms / 1000))} s`));
      }, ms);
      this.waiting.set(id, { resolve, reject, timer });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: Params): void {
    this.write({ jsonrpc: '2.0', method, params });
  }

  stop(): void {
    this.kill('SIGTERM');
  }

  private write(value: Params): void {
    if (!this.gone && this.child.stdin.writable) this.child.stdin.write(`${JSON.stringify(value)}\n`);
  }

  private line(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      log.debug({ length: line.length }, 'agy: a line that is not JSON was left out');
      return;
    }
    if (!isRecord(message)) return;
    if (typeof message.method === 'string') this.incoming(message.method, message.id, isRecord(message.params) ? message.params : {});
    else if (typeof message.id === 'number') this.answered(message.id, message);
  }

  private incoming(method: string, id: unknown, params: Params): void {
    if (id === undefined || id === null) {
      if (method === 'session/update') this.handlers.update(params);
      return;
    }
    if (typeof id !== 'number' && typeof id !== 'string') return;
    const result = this.handlers.request(method, params);
    this.write(result === null ? { jsonrpc: '2.0', id, error: { code: NOT_ANSWERED, message: `Metro does not answer ${method}` } } : { jsonrpc: '2.0', id, result });
  }

  private answered(id: number, message: Params): void {
    const waiter = this.waiting.get(id);
    if (waiter === undefined) return;
    this.waiting.delete(id);
    if (waiter.timer !== null) clearTimeout(waiter.timer);
    const refused = isRecord(message.error) ? message.error : null;
    if (refused === null) waiter.resolve(message.result);
    else waiter.reject(new Error(typeof refused.message === 'string' && refused.message !== '' ? refused.message : 'agy refused the request'));
  }

  private end(code: number | null, said: string): void {
    if (this.gone) return;
    this.gone = true;
    for (const waiter of this.waiting.values()) {
      if (waiter.timer !== null) clearTimeout(waiter.timer);
      waiter.reject(new Error(said === '' ? 'agy stopped' : `agy stopped: ${said}`));
    }
    this.waiting.clear();
    this.handlers.exited(code, said);
  }

  private lastSaid(): string {
    const last = this.stderr.split('\n').map((line) => line.trim()).filter((line) => line !== '').at(-1) ?? '';
    return last.slice(0, SAID_MAX);
  }
}
