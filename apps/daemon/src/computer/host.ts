import { agentUser, asUser, asUserSession, SH, type AgentUser } from '../agent-user/user.js';
import { runBounded, type Capture, type Command, type Ran } from './run.js';

export interface ShellPlace {
  dir: string;
  mark: string;
}

export interface ComputerHost {
  home: string;
  shell: (command: string, place: ShellPlace, timeoutMs: number, out: Capture, err: Capture) => Promise<Ran>;
  script: (script: string, args: readonly string[], out: Capture, err: Capture, input?: string) => Promise<Ran>;
}

export const BASH = '/bin/bash';
const TIMEOUT = '/usr/bin/timeout';
const KILL_AFTER_S = 5;
const BACKSTOP_MS = (KILL_AFTER_S + 10) * 1000;
const GRACE_MS = 5_000;
const SCRIPT_TIMEOUT_MS = 60_000;
const TIMED_OUT_EXITS: ReadonlySet<number> = new Set([124, 137]);

const GONE_NOTE = '[the folder $1 is gone or closed to the agent: this command runs in $HOME]';

export const shellScript = (command: string, mark: string): string =>
  `exec 3>&2 2>&1; cd -- "$1" 2>/dev/null || { printf '%s\\n' "${GONE_NOTE}"; cd -- "$HOME" || exit 1; }; ` +
  `trap 'printf "\\n${mark}%s\\n" "$PWD" >&3' EXIT; set --; ${command}`;

export const shellArgs = (command: string, place: ShellPlace): string[] => [BASH, '-c', shellScript(command, place.mark), 'bash', place.dir];

export const shellCommand = (user: AgentUser, command: string, place: ShellPlace, timeoutMs: number): Command =>
  asUserSession(user, TIMEOUT, ['-k', String(KILL_AFTER_S), String(timeoutMs / 1000), ...shellArgs(command, place)]);

export const scriptCommand = (user: AgentUser, script: string, args: readonly string[]): Command => asUser(user, SH, ['-c', script, 'metro', ...args]);

export function agentHost(user: AgentUser): ComputerHost {
  return {
    home: user.home,
    shell: async (command, place, timeoutMs, out, err) => {
      const ran = await runBounded(shellCommand(user, command, place, timeoutMs), { timeoutMs: timeoutMs + BACKSTOP_MS, graceMs: GRACE_MS, out, err });
      const stopped = ran.status !== null && TIMED_OUT_EXITS.has(ran.status) && ran.ms >= timeoutMs;
      return { ...ran, timedOut: ran.timedOut || stopped };
    },
    script: (script, args, out, err, input) =>
      runBounded(scriptCommand(user, script, args), { timeoutMs: SCRIPT_TIMEOUT_MS, graceMs: GRACE_MS, out, err, ...(input === undefined ? {} : { input }) }),
  };
}

export const agentComputer = (user: AgentUser | null = agentUser()): ComputerHost | null => (user === null ? null : agentHost(user));
