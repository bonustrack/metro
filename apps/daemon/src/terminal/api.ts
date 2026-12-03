import { homedir } from 'node:os';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ApiError } from '@metro-labs/http/api-error';
import { bodyField, readJsonBody, sessionRoute } from '@metro-labs/http/api-http';
import { errMsg, log } from '@metro-labs/core/log';
import { mintTerminalTicket } from './tickets.js';
import { runCommand, type AgentRun, type RunLimits } from '../agent-user/agent-async.js';
import { asAgent, asAgentSession, claudeHome, tmuxBin } from '../agent-user/user.js';
import { inSessionScope } from '../claude/memory.js';
import { tmuxServerUp } from '../claude/session.js';

const PREFIX = '/api/terminal';
const TICKETS = `${PREFIX}/tickets`;
const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const TMUX_LIMITS: RunLimits = { timeoutMs: 10_000, outputMax: 64 * 1024 };

const tmuxArgs = (session: string, home: string): string[] => [
  'new-session',
  '-A',
  '-D',
  '-s',
  session,
  '-c',
  home,
  ';',
  'set-option',
  '-g',
  'mouse',
  'on',
  ';',
  'set-option',
  '-s',
  'set-clipboard',
  'on',
  ';',
  'set-option',
  '-as',
  'terminal-features',
  ',xterm-256color:clipboard',
];

export const tmuxCommand = (session: string, home = claudeHome() ?? homedir()): string[] => {
  const [bin, argv] = asAgentSession(tmuxBin(), tmuxArgs(session, home), { TERM: 'xterm-256color', COLORTERM: 'truecolor' });
  return [bin, ...argv];
};

export async function terminalCommand(session: string): Promise<string[]> {
  const command = tmuxCommand(session);
  if (await tmuxServerUp()) return command;
  const [file = '', ...args] = command;
  const [bin, argv] = inSessionScope([file, args]);
  return [bin, ...argv];
}

export interface TerminalApiDeps {
  command?: (session: string) => string[];
}

async function tmuxAnswer(args: string[]): Promise<AgentRun | null> {
  try {
    return await runCommand(asAgent(tmuxBin(), args), 'tmux', TMUX_LIMITS);
  } catch (err) {
    log.warn({ err: errMsg(err), command: args[0] }, 'terminal: tmux did not answer');
    return null;
  }
}

async function tmuxAvailable(deps: TerminalApiDeps): Promise<boolean> {
  if (deps.command !== undefined) return true;
  return (await tmuxAnswer(['-V']))?.status === 0;
}

async function tmuxSessions(): Promise<string[]> {
  const run = await tmuxAnswer(['list-sessions', '-F', '#{session_name}']);
  if (run?.status !== 0) return [];
  return run.stdout
    .toString('utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => SESSION_RE.test(l));
}

function sessionOf(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '')
    throw new ApiError('name the tmux session to open; GET /api/terminal lists the ones that exist', 400);
  if (typeof raw !== 'string' || !SESSION_RE.test(raw))
    throw new ApiError('a session name is 1 to 32 letters, digits, dots, dashes or underscores', 400);
  return raw;
}

export function handleTerminalRequest(req: IncomingMessage, res: ServerResponse, deps: TerminalApiDeps): boolean {
  return sessionRoute(req, res, { methods: { [PREFIX]: ['GET'], [TICKETS]: ['POST'] }, admin: true, label: 'terminal-api' }, async (session, path) => {
    if (path === PREFIX) return { available: await tmuxAvailable(deps), sessions: await tmuxSessions() };
    const wanted = sessionOf(bodyField(await readJsonBody(req), 'session'));
    const minted = mintTerminalTicket(session.subject, wanted);
    log.info({ subject: session.subject, session: wanted }, 'terminal: ticket minted');
    return { ...minted, session: wanted, path: `${PREFIX}/${minted.ticket}` };
  });
}
