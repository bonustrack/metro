import { agentUser, asUser, asUserSession, SH, type AgentUser } from '../agent-user/user.js';
import { runBounded, type Capture, type Command, type Ran } from './run.js';

export interface ComputerHost {
  home: string;
  shell: (command: string, timeoutMs: number, out: Capture) => Promise<Ran>;
  script: (script: string, args: readonly string[], out: Capture, err: Capture, input?: string) => Promise<Ran>;
}

export const BASH = '/bin/bash';
const TIMEOUT = '/usr/bin/timeout';
const KILL_AFTER_S = 5;
const BACKSTOP_MS = (KILL_AFTER_S + 10) * 1000;
const GRACE_MS = 5_000;
const SCRIPT_TIMEOUT_MS = 60_000;
const TIMED_OUT_EXITS: ReadonlySet<number> = new Set([124, 137]);

export const shellScript = (command: string): string => `exec 2>&1; cd -- "$HOME" || exit 1; ${command}`;

export const shellCommand = (user: AgentUser, command: string, timeoutMs: number): Command =>
  asUserSession(user, TIMEOUT, ['-k', String(KILL_AFTER_S), String(timeoutMs / 1000), BASH, '-c', shellScript(command)]);

export const scriptCommand = (user: AgentUser, script: string, args: readonly string[]): Command => asUser(user, SH, ['-c', script, 'metro', ...args]);

export function agentHost(user: AgentUser): ComputerHost {
  return {
    home: user.home,
    shell: async (command, timeoutMs, out) => {
      const ran = await runBounded(shellCommand(user, command, timeoutMs), { timeoutMs: timeoutMs + BACKSTOP_MS, graceMs: GRACE_MS, out, err: out });
      const stopped = ran.status !== null && TIMED_OUT_EXITS.has(ran.status) && ran.ms >= timeoutMs;
      return { ...ran, timedOut: ran.timedOut || stopped };
    },
    script: (script, args, out, err, input) =>
      runBounded(scriptCommand(user, script, args), { timeoutMs: SCRIPT_TIMEOUT_MS, graceMs: GRACE_MS, out, err, ...(input === undefined ? {} : { input }) }),
  };
}

export const agentComputer = (user: AgentUser | null = agentUser()): ComputerHost | null => (user === null ? null : agentHost(user));
