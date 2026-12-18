import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import type { Caller } from '../server-route.js';
import { Screen } from './claude-screen.js';

const COLS = 1000;
const ROWS = 40;
const LINK_WAIT_MS = 30_000;
const TOKEN_WAIT_MS = 60_000;
const DRAIN_MS = 500;
const ENTER_AFTER_MS = 500;
const URL_RE = /https:\/\/[^\s"'`<>]+/g;
const TOKEN_RE = /sk-ant-oat01-[A-Za-z0-9_-]{32,512}(?![A-Za-z0-9_-])/;
const STORE = 'Store this token';
const PROCESSING = 'Processing authentication';
const CREATED = 'token created successfully';
const REFUSED_RE = /OAuth error/i;
const LINK_HOSTS = ['claude.com', 'claude.ai', 'anthropic.com'];
const TTL_MS = 10 * 60_000;
const LIVE_MAX = 3;
export const AGAIN = 'press Sign in with Claude again';
export const NOT_STARTED = 'Claude Code did not start the sign-in. Try again in a minute.';

export interface ClaudeSignIn {
  link: Promise<string>;
  answer: (code: string) => Promise<string>;
  stop: () => void;
}

export type StartSignIn = () => ClaudeSignIn;

function signInHost(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return LINK_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}

export const signInLinkIn = (text: string): string | null => (text.match(URL_RE) ?? []).map((url) => url.replace(/[.,)]+$/, '')).find(signInHost) ?? null;

export function tokenIn(screen: string): string | null {
  const found = TOKEN_RE.exec(screen);
  return found !== null && screen.includes(STORE, found.index) ? found[0] : null;
}

export function stageOf(screen: string): string {
  if (screen.includes(CREATED)) return 'the token screen showed but its token was not read';
  if (screen.includes(PROCESSING)) return 'Claude Code was still processing the code';
  return 'Claude Code showed nothing new after the code';
}

const PROGRAMS: Record<string, () => string> = {
  'linux-x64': () => require.resolve('@anthropic-ai/claude-agent-sdk-linux-x64/claude'),
  'darwin-arm64': () => require.resolve('@anthropic-ai/claude-agent-sdk-darwin-arm64/claude'),
};

export function claudeProgram(): string {
  const program = PROGRAMS[`${process.platform}-${process.arch}`];
  if (program === undefined) throw new Error(`no Claude Code for ${process.platform}-${process.arch}`);
  return program();
}

interface Waiter {
  resolve: (value: string) => void;
  reject: (err: Error) => void;
  find: (screen: string) => string | null;
  timer: ReturnType<typeof setTimeout>;
}

class SignInRun implements ClaudeSignIn {
  readonly link: Promise<string>;
  private readonly screen = new Screen(COLS, ROWS);
  private exited = false;
  private stopped = false;
  private readonly waiters = new Set<Waiter>();
  private readonly home: string;
  private readonly terminal: Bun.Terminal;
  private readonly proc: Bun.Subprocess;

  constructor(command: string[]) {
    this.home = mkdtempSync(join(tmpdir(), 'metro-claude-signin-'));
    const empty = join(this.home, 'bin');
    mkdirSync(empty);
    const decoder = new TextDecoder();
    this.terminal = new Bun.Terminal({
      cols: COLS,
      rows: ROWS,
      data: (_term, chunk: Uint8Array) => {
        this.note(decoder.decode(chunk, { stream: true }));
      },
    });
    this.proc = this.spawn(command, empty);
    this.link = this.wait(signInLinkIn, LINK_WAIT_MS, () => 'Claude Code offered no sign-in link');
    this.link.catch(() => undefined);
    this.proc.exited
      .then(() => {
        this.exited = true;
        setTimeout(() => {
          this.fail('Claude Code ended the sign-in');
        }, DRAIN_MS).unref();
      })
      .catch((err: unknown) => {
        this.exited = true;
        this.fail(`Claude Code could not run: ${errMsg(err)}`);
      });
  }

  answer(code: string): Promise<string> {
    if (this.exited || this.stopped) return Promise.reject(new Error('Claude Code ended the sign-in'));
    const found = this.wait((screen) => tokenIn(screen) ?? (REFUSED_RE.test(screen) ? '' : null), TOKEN_WAIT_MS, () => `Claude Code printed no token: ${stageOf(this.screen.text())}`);
    this.terminal.write(Buffer.from(code, 'utf8'));
    setTimeout(() => {
      if (!this.stopped && !this.exited) this.terminal.write(Buffer.from('\r', 'utf8'));
    }, ENTER_AFTER_MS).unref();
    return found.then((token) => {
      if (token === '') throw new Error('Claude refused the code');
      return token;
    });
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.fail('the sign-in was stopped');
    this.screen.clear();
    if (!this.exited) this.proc.kill();
    this.terminal.close();
    try {
      rmSync(this.home, { recursive: true, force: true });
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'models: the folder of a Claude sign-in could not be removed');
    }
  }

  private spawn(command: string[], empty: string): Bun.Subprocess {
    const env = { PATH: empty, HOME: this.home, CLAUDE_CONFIG_DIR: this.home, TERM: 'xterm-256color', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
    try {
      return Bun.spawn(command, { terminal: this.terminal, env, cwd: this.home });
    } catch (err) {
      this.terminal.close();
      rmSync(this.home, { recursive: true, force: true });
      throw err;
    }
  }

  private wait(find: (screen: string) => string | null, ms: number, timeout: () => string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(waiter);
        reject(new Error(timeout()));
      }, ms);
      timer.unref();
      const waiter: Waiter = { resolve, reject, find, timer };
      this.waiters.add(waiter);
      this.check();
    });
  }

  private note(chunk: string): void {
    if (this.stopped) return;
    this.screen.write(chunk);
    this.check();
  }

  private check(): void {
    if (this.waiters.size === 0) return;
    const screen = this.screen.text();
    for (const waiter of this.waiters) {
      const found = waiter.find(screen);
      if (found === null) continue;
      clearTimeout(waiter.timer);
      this.waiters.delete(waiter);
      waiter.resolve(found);
    }
  }

  private fail(reason: string): void {
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error(reason));
    }
    this.waiters.clear();
  }
}

export const startSignIn = (command: string[] = [claudeProgram(), 'setup-token']): ClaudeSignIn => new SignInRun(command);

interface Pending {
  owner: string;
  userId: string;
  connection: string | null;
  run: ClaudeSignIn;
  timer: ReturnType<typeof setTimeout>;
}

export class ClaudeLogins {
  private readonly open = new Map<string, Pending>();

  constructor(
    private readonly start: StartSignIn = startSignIn,
    private readonly ttlMs = TTL_MS,
  ) {}

  begin(owner: string, userId: string, connection: string | null): { ticket: string; run: ClaudeSignIn } {
    for (const [ticket, pending] of this.open) if (pending.userId === userId) this.end(ticket);
    if (this.open.size >= LIVE_MAX) throw new ApiError('Metro has too many Claude sign-ins running. Try again in a few minutes.', 503);
    let run: ClaudeSignIn;
    try {
      run = this.start();
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'models: Claude Code could not start a sign-in');
      throw new ApiError(NOT_STARTED, 503);
    }
    const ticket = randomBytes(32).toString('base64url');
    const timer = setTimeout(() => {
      this.end(ticket);
    }, this.ttlMs);
    timer.unref();
    this.open.set(ticket, { owner, userId, connection, run, timer });
    return { ticket, run };
  }

  take(ticket: string, caller: Caller): Pending {
    const pending = this.open.get(ticket);
    if (pending?.owner !== caller.owner || pending.userId !== caller.session.userId) throw new ApiError(`this sign-in has expired or already finished; ${AGAIN}`, 404);
    clearTimeout(pending.timer);
    this.open.delete(ticket);
    return pending;
  }

  end(ticket: string): void {
    const pending = this.open.get(ticket);
    if (pending === undefined) return;
    clearTimeout(pending.timer);
    this.open.delete(ticket);
    pending.run.stop();
  }
}
