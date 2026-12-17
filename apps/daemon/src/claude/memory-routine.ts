import { join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { existsSync, readFileSync } from '../agent-user/agent-fs.js';
import { readCrontab, withBlock, writeCrontab } from '../agent-user/crontab.js';
import { writeHomeText } from '../agent-user/home-fs.js';
import { realRunner, type Runner } from '../agent-user/schedules.js';
import { agentPath, agentUser, type AgentUser } from '../agent-user/user.js';

const BEGIN = '# metro memory routine: begin';
const END = '# metro memory routine: end';

export interface MemoryRunDeps {
  user?: AgentUser | null;
  runner?: Runner;
  cli?: string;
  port?: string;
}

export const launcherPath = (user: AgentUser): string => join(user.home, '.metro', 'bin', 'memory-routine');
const quoted = (text: string): string => `'${text.replace(/'/g, '\'\\\'\'')}'`;

export function launcherText(user: AgentUser, cli: string, port: string): string {
  return [
    '#!/bin/sh',
    `PATH=${quoted(agentPath(user))}`,
    'export PATH',
    ...(port === '' ? [] : [`METRO_WEBHOOK_PORT=${quoted(port)}`, 'export METRO_WEBHOOK_PORT']),
    'cd "$HOME" || exit 1',
    `exec node ${quoted(cli)} memory "$@"`,
    '',
  ].join('\n');
}

function placeLauncher(path: string, text: string): void {
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return;
  writeHomeText(path, text, 0o755);
}

const envText = (name: string): string => process.env[name]?.trim() ?? '';

export function ensureMemoryRun(deps: MemoryRunDeps = {}): boolean {
  const user = deps.user === undefined ? agentUser() : deps.user;
  const cli = deps.cli ?? envText('METRO_CLI_BIN');
  if (user === null || cli === '') return false;
  const runner = deps.runner ?? realRunner;
  const launcher = launcherPath(user);
  placeLauncher(launcher, launcherText(user, cli, deps.port ?? envText('METRO_WEBHOOK_PORT')));
  const lines = readCrontab(user, runner);
  const dropped = writeCrontab(user, runner, lines, withBlock(lines, BEGIN, END, [], (line) => line.includes(launcher)));
  if (dropped) log.info("memory-routine: removed the server's own memory job from the crontab, since the Memory routine on metro.box starts the run now");
  return dropped;
}

export function tryMemoryRun(): void {
  try {
    ensureMemoryRun();
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'memory-routine: could not set up the memory run');
  }
}
