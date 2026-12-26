import type { Readable, Writable } from 'node:stream';
import { createInterface } from 'node:readline';
import { CHAT_ERROR_MAX, clip } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';

const CALL_MS = 60_000;
const KILL_MS = 3_000;
const LINE_MAX = 16 * 1024 * 1024;
const REFUSED = -32601;

export interface CodexChild {
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr: Readable;
  kill(signal?: NodeJS.Signals): boolean;
  on(event: 'error', listener: (err: Error) => void): this;
  on(event: 'close', listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
}

export interface RpcHooks {
  notify(method: string, params: Record<string, unknown>): void;
  gone(reason: string): void;
}

interface Call {
  resolve: (result: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  answered?: (result: Record<string, unknown>) => void;
}

class CodexError extends Error {
  constructor(message: string, readonly code: number | null) {
    super(message);
  }
}

const errorOf = (raw: unknown): CodexError => {
  const message = isRecord(raw) && typeof raw.message === 'string' && raw.message !== '' ? raw.message : 'Codex refused the request';
  return new CodexError(clip(message, CHAT_ERROR_MAX), isRecord(raw) && typeof raw.code === 'number' ? raw.code : null);
};

export class CodexRpc {
  private seq = 0;
  private readonly calls = new Map<number, Call>();
  private ended: string | null = null;
  private stderrBytes = 0;

  constructor(private readonly child: CodexChild, private readonly hooks: RpcHooks, private readonly callMs = CALL_MS) {
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', (line) => { this.line(line); });
    child.stderr.on('data', (chunk: Buffer) => { this.stderrBytes += chunk.length; });
    child.stdin.on('error', (err) => { log.debug({ err: errMsg(err) }, 'codex: the app-server input closed'); });
    child.on('error', (err) => { this.end(`Codex could not run: ${errMsg(err)}`); });
    child.on('close', (code, signal) => { this.end(`Codex stopped (${signal ?? `exit ${String(code)}`})`); });
  }

  readonly alive = (): boolean => this.ended === null;

  request(method: string, params: Record<string, unknown>, answered?: (result: Record<string, unknown>) => void): Promise<Record<string, unknown>> {
    if (this.ended !== null) return Promise.reject(new CodexError(this.ended, null));
    this.seq += 1;
    const id = this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.calls.delete(id);
        reject(new CodexError(`Codex did not answer ${method} in time`, null));
      }, this.callMs);
      this.calls.set(id, { resolve, reject, timer, ...(answered === undefined ? {} : { answered }) });
      this.write({ id, method, params });
    });
  }

  notify(method: string, params: Record<string, unknown> = {}): void {
    this.write({ method, params });
  }

  close(): void {
    if (this.child.stdin.writable) this.child.stdin.end();
    setTimeout(() => {
      if (this.ended === null) this.child.kill('SIGTERM');
    }, KILL_MS).unref();
  }

  kill(signal: NodeJS.Signals = 'SIGKILL'): void {
    if (this.ended === null) this.child.kill(signal);
  }

  private write(value: Record<string, unknown>): void {
    if (this.ended === null && this.child.stdin.writable) this.child.stdin.write(`${JSON.stringify(value)}\n`);
  }

  private line(line: string): void {
    if (line.length > LINE_MAX) {
      log.warn({ bytes: line.length }, 'codex: a line from the app-server was over the limit, so it was dropped');
      return;
    }
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      log.debug({ bytes: line.length }, 'codex: the app-server wrote a line that is not JSON');
      return;
    }
    if (isRecord(value)) this.message(value);
  }

  private message(value: Record<string, unknown>): void {
    const method = typeof value.method === 'string' ? value.method : null;
    if (method !== null && value.id !== undefined) this.refuse(value.id, method);
    else if (method !== null) this.hooks.notify(method, isRecord(value.params) ? value.params : {});
    else if (typeof value.id === 'number') this.answered(value.id, value);
  }

  private refuse(id: unknown, method: string): void {
    log.info({ method }, 'codex: the app-server asked Metro something it does not answer, so it was refused');
    this.write({ id, error: { code: REFUSED, message: 'Metro does not answer this request.' } });
  }

  private answered(id: number, value: Record<string, unknown>): void {
    const call = this.calls.get(id);
    if (call === undefined) return;
    this.calls.delete(id);
    clearTimeout(call.timer);
    if (value.error !== undefined) {
      call.reject(errorOf(value.error));
      return;
    }
    const result = isRecord(value.result) ? value.result : {};
    call.answered?.(result);
    call.resolve(result);
  }

  private end(reason: string): void {
    if (this.ended !== null) return;
    this.ended = reason;
    log.info({ stderr: this.stderrBytes }, 'codex: the app-server ended');
    for (const call of this.calls.values()) {
      clearTimeout(call.timer);
      call.reject(new CodexError(reason, null));
    }
    this.calls.clear();
    this.hooks.gone(reason);
  }
}
