import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { errMsg, log } from '@metro-labs/core/log';
import { resendOf, runnerLine, runnerMessage, runnerSetupOf, type RunnerSetup } from '@metro-labs/core/runner-link';
import { TranscriptMirror } from './runner-mirror.js';

const SETUP_MS = 10_000;
const KILL_MS = 5_000;
const LINE_MAX = 8 * 1024 * 1024;
const STDERR_CHUNK = 4_000;
const SESSION_MARK = '{"t":"session"';
const SIGNALS: ReadonlySet<string> = new Set(['SIGTERM', 'SIGKILL']);

export interface RunnerSocket {
  send(text: string): void;
  close(code?: number, reason?: string): void;
}

export type StartChat = (setup: RunnerSetup) => ChildProcessWithoutNullStreams;

export type SignalChat = (child: ChildProcessWithoutNullStreams, signal: NodeJS.Signals) => void;

function sessionOf(line: string): string | null {
  if (!line.startsWith(SESSION_MARK)) return null;
  try {
    const value = JSON.parse(line) as { id?: unknown };
    return typeof value.id === 'string' ? value.id : null;
  } catch {
    return null;
  }
}

export class RunnerProcess {
  private child: ChildProcessWithoutNullStreams | null = null;
  private readonly mirror: TranscriptMirror;
  private readonly setupTimer: ReturnType<typeof setTimeout>;
  private gone = false;
  private exited = false;

  constructor(private readonly socket: RunnerSocket, private readonly start: StartChat, private readonly signal: SignalChat, root: string) {
    this.mirror = new TranscriptMirror(root, (line) => { this.socket.send(line); });
    this.setupTimer = setTimeout(() => { this.socket.close(1008, 'no setup'); }, SETUP_MS);
  }

  message(text: string): void {
    const runner = runnerMessage(text);
    if (this.child === null) {
      this.first(runner);
      return;
    }
    if (runner === null) {
      if (this.child.stdin.writable) this.child.stdin.write(`${text}\n`);
      return;
    }
    this.control(this.child, runner);
  }

  closed(): void {
    this.gone = true;
    clearTimeout(this.setupTimer);
    const child = this.child;
    if (child === null || this.exited) return;
    this.signal(child, 'SIGTERM');
    setTimeout(() => {
      if (!this.exited) this.signal(child, 'SIGKILL');
    }, KILL_MS).unref();
  }

  private first(runner: Record<string, unknown> | null): void {
    const setup = runner === null ? null : runnerSetupOf(runner);
    if (setup === null) {
      this.socket.close(1008, 'the first message must be the setup');
      return;
    }
    clearTimeout(this.setupTimer);
    try {
      this.child = this.start(setup);
      this.wire(this.child);
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'runner: a chat process could not start');
      this.socket.send(runnerLine('exit', { code: null }));
      this.socket.close(1011, 'the chat process could not start');
    }
  }

  private control(child: ChildProcessWithoutNullStreams, runner: Record<string, unknown>): void {
    if (runner.t === 'runner.eof') child.stdin.end();
    else if (runner.t === 'runner.signal' && typeof runner.signal === 'string' && SIGNALS.has(runner.signal)) this.signal(child, runner.signal as NodeJS.Signals);
    else {
      const resend = resendOf(runner);
      if (resend !== null) this.mirror.resend(resend.path, resend.from);
    }
  }

  private wire(child: ChildProcessWithoutNullStreams): void {
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', (line) => { this.line(line); });
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      for (let at = 0; at < text.length; at += STDERR_CHUNK) this.socket.send(runnerLine('stderr', { text: text.slice(at, at + STDERR_CHUNK) }));
    });
    child.stdin.on('error', (err) => { log.debug({ err: errMsg(err) }, 'runner: the chat process input closed'); });
    child.on('error', (err) => { log.warn({ err: errMsg(err) }, 'runner: the chat process failed'); });
    child.on('close', (code) => { this.ended(code); });
  }

  private line(line: string): void {
    if (line.length > LINE_MAX) {
      log.warn({ bytes: line.length }, 'runner: a line from the chat process was over the limit, so it was dropped');
      return;
    }
    const session = sessionOf(line);
    if (session !== null) this.mirror.watch(session);
    this.socket.send(line);
  }

  private ended(code: number | null): void {
    this.exited = true;
    this.mirror.stop();
    if (this.gone) return;
    this.socket.send(runnerLine('exit', { code }));
    this.socket.close(1000, 'the chat process ended');
  }
}
