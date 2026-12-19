import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { oneLine } from '@metro-labs/core/approval-fields';
import { errMsg, log } from '@metro-labs/core/log';
import { agyBin, agyEnv } from './agy-env.js';

const GOOGLE = 'https://accounts.google.com/';
const URL_MAX = 8_192;
const WAIT_MS = 10 * 60_000;
const START_MS = 10_000;
const CODE_MS = 60_000;
const ASK_MS = 8_000;
const REASON_MAX = 200;
const TIMED_OUT = Symbol('timed out');
const QUERY_RE = /(https?:\/\/[^\s?#]*)[?#]\S*/g;
const SPACE_RE = /\s/;
const REPLACED = 'another sign-in replaced this one';
const EXPIRED = 'the sign-in waited 10 minutes for its code, so it was stopped; start a new one';
const STOPPED = 'the sign-in was stopped';

export class LoginError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

interface Run {
  child: ChildProcessWithoutNullStreams;
  exited: Promise<number | null>;
  last: () => string;
}

interface Attempt {
  run: Run;
  url: string | null;
  coding: boolean;
  stopped: string | null;
  timer: ReturnType<typeof setTimeout>;
}

function runAgy(bin: string, args: string[], env: NodeJS.ProcessEnv, onOut?: (line: string) => void): Run {
  const child = spawn(bin, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let last = '';
  const note = (line: string): void => {
    if (line.trim() !== '') last = line;
  };
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
    note(line);
    onOut?.(line);
  });
  createInterface({ input: child.stderr, crlfDelay: Infinity }).on('line', note);
  child.stdin.on('error', (err) => { log.debug({ err: errMsg(err) }, 'runner: agy closed its input'); });
  const exited = new Promise<number | null>((resolve) => {
    child.on('error', (err) => {
      last = `agy could not start (${errMsg(err)})`;
      resolve(null);
    });
    child.on('close', (code) => { resolve(code); });
  });
  return { child, exited, last: () => last };
}

function within<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => { resolve(TIMED_OUT); }, ms);
  });
  return Promise.race([promise, late]).finally(() => { clearTimeout(timer); });
}

function reasonOf(run: Run, exit: number | null, code: string | null): string {
  const raw = code === null ? run.last() : run.last().split(code).join('[code]');
  const line = oneLine(raw).replace(QUERY_RE, '$1').trim().slice(0, REASON_MAX);
  if (line !== '') return line;
  return exit === null ? 'agy was stopped' : `agy ended with code ${String(exit)}`;
}

const isSignInUrl = (text: string): boolean => text.startsWith(GOOGLE) && text.length <= URL_MAX && !SPACE_RE.test(text);

export class AgyLogin {
  private attempt: Attempt | null = null;

  constructor(private readonly env: NodeJS.ProcessEnv, private readonly key: string) {}

  async status(): Promise<{ signedIn: boolean; waiting: boolean }> {
    const signedIn = await this.signedIn();
    return { signedIn, waiting: this.attempt !== null };
  }

  async start(): Promise<{ url: string }> {
    this.stop(REPLACED);
    let found: (url: string) => void = () => undefined;
    const printed = new Promise<string>((resolve) => { found = resolve; });
    const run = this.run(['login', '--no-browser'], (line) => {
      if (isSignInUrl(line.trim())) found(line.trim());
    });
    const attempt: Attempt = { run, url: null, coding: false, stopped: null, timer: setTimeout(() => { this.expire(attempt); }, WAIT_MS) };
    attempt.timer.unref();
    this.attempt = attempt;
    run.exited.then(() => { this.ended(attempt); }, (err: unknown) => { log.warn({ err: errMsg(err) }, 'runner: the Google sign-in ended oddly'); });
    const url = await within(Promise.race([printed, run.exited.then(() => null)]), START_MS);
    if (attempt.stopped !== null) throw new LoginError(attempt.stopped, 409);
    if (typeof url === 'string') {
      attempt.url = url;
      log.info('runner: a Google sign-in for agy waits for its code');
      return { url };
    }
    this.end(attempt, STOPPED);
    const reason = url === TIMED_OUT ? 'agy printed no Google sign-in address within 10 seconds' : `agy printed no Google sign-in address: ${reasonOf(run, null, null)}`;
    log.warn({ reason }, 'runner: a Google sign-in could not start');
    throw new LoginError(reason, 502);
  }

  async code(code: string): Promise<{ signedIn: boolean }> {
    const attempt = this.attempt;
    if (attempt === null || attempt.url === null || attempt.coding) throw new LoginError('no Google sign-in waits for a code; start a new one', 409);
    attempt.coding = true;
    attempt.run.child.stdin.end(`${code}\n`);
    const exit = await within(attempt.run.exited, CODE_MS);
    if (exit === TIMED_OUT) {
      this.end(attempt, STOPPED);
      log.warn('runner: agy did not finish the Google sign-in within 60 seconds');
      throw new LoginError('agy did not finish signing in within 60 seconds', 502);
    }
    if (attempt.stopped !== null) throw new LoginError(attempt.stopped, 409);
    if (exit !== 0) {
      const reason = reasonOf(attempt.run, exit, code);
      log.warn({ reason }, 'runner: agy refused the Google sign-in');
      throw new LoginError(`agy refused the sign-in: ${reason}`, 502);
    }
    const signedIn = await this.signedIn();
    log.info({ signedIn }, 'runner: agy finished the Google sign-in');
    return { signedIn };
  }

  async logout(): Promise<{ signedIn: false }> {
    this.stop(STOPPED);
    const run = this.run(['logout']);
    run.child.stdin.end();
    const exit = await within(run.exited, ASK_MS);
    if (exit === TIMED_OUT) run.child.kill('SIGKILL');
    if (exit !== 0 && (await this.signedIn())) {
      const reason = exit === TIMED_OUT ? 'agy did not sign out within 8 seconds' : `agy could not sign out: ${reasonOf(run, exit, null)}`;
      log.warn({ reason }, 'runner: agy is still signed in to Google');
      throw new LoginError(reason, 502);
    }
    log.info('runner: agy is signed out of Google');
    return { signedIn: false };
  }

  stop(why = STOPPED): void {
    if (this.attempt !== null) this.end(this.attempt, why);
  }

  private async signedIn(): Promise<boolean> {
    const run = this.run(['login', '--status']);
    run.child.stdin.end();
    const exit = await within(run.exited, ASK_MS);
    if (exit === TIMED_OUT) {
      run.child.kill('SIGKILL');
      throw new LoginError('agy did not say within 8 seconds whether it is signed in', 502);
    }
    if (exit === 0 || exit === 1) return exit === 0;
    throw new LoginError(`agy could not say whether it is signed in: ${reasonOf(run, exit, null)}`, 502);
  }

  private run(args: string[], onOut?: (line: string) => void): Run {
    let env: NodeJS.ProcessEnv;
    try {
      env = agyEnv(this.env, this.key);
    } catch (err) {
      throw new LoginError(errMsg(err), 503);
    }
    return runAgy(agyBin(this.env), args, env, onOut);
  }

  private expire(attempt: Attempt): void {
    log.info('runner: a Google sign-in waited 10 minutes for its code, so it was stopped');
    this.end(attempt, EXPIRED);
  }

  private end(attempt: Attempt, why: string): void {
    attempt.stopped ??= why;
    this.ended(attempt);
    attempt.run.child.kill('SIGKILL');
  }

  private ended(attempt: Attempt): void {
    clearTimeout(attempt.timer);
    if (this.attempt === attempt) this.attempt = null;
  }
}
