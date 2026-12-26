import { spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Options, Query, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { newId } from '@metro-labs/core/ids';
import { errMsg, log } from '@metro-labs/core/log';
import type { OpenSession } from './runner.js';

const PREFIX = 'metro-private-';
const NAME_RE = /^metro-private-(\d+)-/;
const TERM_MS = 3_000;
const KILL_MS = 2_000;
const POLL_MS = 25;
const CLAUDE_SHARED = ['settings.json', 'settings.local.json', 'CLAUDE.md', '.credentials.json', 'agents', 'commands', 'output-styles', 'plugins', 'rules', 'skills'];

export interface PrivateChild {
  alive(): boolean;
  kill(signal: NodeJS.Signals): void;
}

const open = new Set<string>();

function drop(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 3 });
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'chat: the temporary folder of a private chat could not be removed');
  }
}

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err instanceof Error && 'code' in err && err.code === 'EPERM';
  }
}

export function sweepPrivateHomes(root = tmpdir()): void {
  let names: string[] = [];
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const name of names) {
    const pid = Number(NAME_RE.exec(name)?.[1]);
    if (Number.isSafeInteger(pid) && pid > 0 && !running(pid)) drop(join(root, name));
  }
}

async function until(done: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) await new Promise<void>((resolve) => { setTimeout(resolve, POLL_MS); });
  return done();
}

export class PrivateHome {
  readonly path = join(tmpdir(), `${PREFIX}${String(process.pid)}-${newId()}`);
  readonly tmp = join(this.path, 'tmp');

  constructor() {
    sweepPrivateHomes();
    if (open.size === 0) process.once('exit', () => { for (const path of open) drop(path); });
    open.add(this.path);
    mkdirSync(this.tmp, { recursive: true, mode: 0o700 });
  }

  async close(child: PrivateChild | null): Promise<void> {
    if (child !== null && child.alive()) {
      child.kill('SIGTERM');
      if (!(await until(() => !child.alive(), TERM_MS))) child.kill('SIGKILL');
      await until(() => !child.alive(), KILL_MS);
    }
    drop(this.path);
  }
}

const childOf = (child: ChildProcess): PrivateChild => ({
  alive: () => child.pid !== undefined && child.exitCode === null && child.signalCode === null,
  kill: (signal) => { child.kill(signal); },
});

class PrivateClaude {
  private readonly home = new PrivateHome();
  private child: PrivateChild | null = null;

  constructor(claudeDir: string) {
    const config = join(this.home.path, 'claude');
    mkdirSync(config, { mode: 0o700 });
    for (const name of CLAUDE_SHARED) if (existsSync(join(claudeDir, name))) symlinkSync(join(claudeDir, name), join(config, name));
    const state = [join(claudeDir, '.claude.json'), join(homedir(), '.claude.json')].find((path) => existsSync(path));
    if (state !== undefined) copyFileSync(state, join(config, '.claude.json'));
  }

  options(options: Options): Options {
    return {
      ...options,
      env: { ...options.env, CLAUDE_CONFIG_DIR: join(this.home.path, 'claude'), CLAUDE_CODE_TMPDIR: this.home.tmp },
      spawnClaudeCodeProcess: ({ command, args, cwd, env, signal }) => {
        const child = spawn(command, args, { cwd, env, signal, stdio: ['pipe', 'pipe', 'ignore'] });
        this.child = childOf(child);
        return child;
      },
    };
  }

  close(): Promise<void> {
    return this.home.close(this.child);
  }
}

export function openClaude(start: OpenSession, prompt: AsyncIterable<SDKUserMessage>, options: Options, privateFrom: string | null): { session: Query; clean: () => Promise<void> } {
  if (privateFrom === null) return { session: start({ prompt, options }), clean: () => Promise.resolve() };
  const secret = new PrivateClaude(privateFrom);
  return { session: start({ prompt, options: secret.options(options) }), clean: () => secret.close() };
}
