import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { runningAsMetro } from '../metro-user/privilege.js';

export const AGENT_NAME = 'agent';
export const SH = '/bin/sh';
export const SYSTEM_PATH = '/usr/bin:/bin';
const TMUX = '/usr/bin/tmux';
const AGENT_PATH = ['.local/bin', '/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin'];

export interface AgentUser {
  name: string;
  uid: number;
  gid: number;
  home: string;
}

export interface UserHost {
  metro: boolean;
  lookup: (name: string) => AgentUser | null;
}

function lookupUser(name: string): AgentUser | null {
  const run = spawnSync('getent', ['passwd', name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  if (run.error !== undefined || run.status !== 0) return null;
  const [, , uid = '', gid = '', , home = ''] = run.stdout.trim().split(':');
  const u = Number(uid);
  const g = Number(gid);
  return Number.isInteger(u) && u > 0 && Number.isInteger(g) && home.startsWith('/') ? { name, uid: u, gid: g, home } : null;
}

const realHost = (): UserHost => ({ metro: runningAsMetro(), lookup: lookupUser });

export const agentUserExpected = (host: UserHost = realHost()): boolean => host.metro;

let cached: AgentUser | null = null;

export function agentUser(host: UserHost = realHost()): AgentUser | null {
  if (!agentUserExpected(host)) return null;
  cached ??= host.lookup(AGENT_NAME);
  return cached;
}

export const agentUserMissing = (host: UserHost = realHost()): boolean => agentUserExpected(host) && agentUser(host) === null;

export function forgetAgentUser(): void {
  cached = null;
}

export const agentPath = (user: AgentUser): string => AGENT_PATH.map((p) => (p.startsWith('/') ? p : join(user.home, p))).join(':');

function agentEnv(user: AgentUser, path: string, extra: Record<string, string>): string[] {
  const env = {
    HOME: user.home,
    USER: user.name,
    LOGNAME: user.name,
    SHELL: '/bin/bash',
    LANG: process.env.LANG ?? 'C.UTF-8',
    TERM: process.env.TERM ?? 'xterm-256color',
    ...extra,
    PATH: path,
  };
  return Object.entries(env).map(([k, v]) => `${k}=${v}`);
}

const sudoAs = (user: AgentUser, path: string, file: string, args: readonly string[], extra: Record<string, string>): [string, string[]] =>
  ['sudo', ['-n', '-u', user.name, '--', 'env', '-i', ...agentEnv(user, path, extra), file, ...args]];

export function asUser(user: AgentUser | null, file: string, args: readonly string[], extra: Record<string, string> = {}): [string, string[]] {
  return user === null ? [file, [...args]] : sudoAs(user, SYSTEM_PATH, file, args, extra);
}

export function asUserSession(user: AgentUser | null, file: string, args: readonly string[], extra: Record<string, string> = {}): [string, string[]] {
  return user === null ? [file, [...args]] : sudoAs(user, agentPath(user), file, args, extra);
}

export const asAgent = (file: string, args: readonly string[], extra: Record<string, string> = {}): [string, string[]] =>
  asUser(agentUser(), file, args, extra);

export const asAgentSession = (file: string, args: readonly string[], extra: Record<string, string> = {}): [string, string[]] =>
  asUserSession(agentUser(), file, args, extra);

export const agentCommand = (command: readonly string[], extra: Record<string, string> = {}): string[] => {
  const [file = '', ...args] = command;
  const [bin, argv] = asAgent(file, args, extra);
  return [bin, ...argv];
};

export const tmuxBin = (user: AgentUser | null = agentUser()): string => (user === null ? 'tmux' : TMUX);

export const claudeHome = (user = agentUser()): string | null => (user === null ? null : user.home);

export const agentViewDir = (user: AgentUser): string => join(user.home, '.metro', 'agents');
