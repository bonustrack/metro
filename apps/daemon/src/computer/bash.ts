import { randomBytes } from 'node:crypto';
import type { ToolResult } from '@metro-labs/core/stations/types';
import { errMsg } from '@metro-labs/core/log';
import { errResult, ok } from '../mcp/ctx.js';
import type { ComputerHost } from './host.js';
import { startJob } from './job-tools.js';
import { Capture, type Ran } from './run.js';
import type { ComputerSession } from './session.js';

export const BASH_DEFAULT_MS = 120_000;
export const BASH_MAX_MS = 600_000;
export const OUTPUT_HEAD = 20_000;
export const OUTPUT_TAIL = 10_000;

const TIMEOUT_RULE = `timeout_ms must be a whole number of milliseconds from 1000 to ${String(BASH_MAX_MS)}`;

function timeoutOf(raw: unknown): number | null {
  if (raw === undefined || raw === null) return BASH_DEFAULT_MS;
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1000 && raw <= BASH_MAX_MS ? raw : null;
}

const ERR_HEAD = 4_096;
const ERR_TAIL = 8_192;

interface Said {
  text: string;
  dir: string | null;
}

function markedDir(raw: string, mark: string): { dir: string | null; rest: string } {
  const at = raw.lastIndexOf(mark);
  if (at < 0) return { dir: null, rest: raw };
  const end = raw.indexOf('\n', at);
  if (end < 0) return { dir: raw.slice(at + mark.length), rest: raw.slice(0, at) };
  return { dir: raw.slice(at + mark.length, end), rest: raw.slice(0, at).replace(/\n$/, '') + raw.slice(end + 1) };
}

function saidOf(out: Capture, err: Capture, mark: string): Said {
  const text = out.total === 0 ? '' : out.text();
  const { dir, rest } = markedDir(err.total === 0 ? '' : err.text(), mark);
  if (rest.trim() === '') return { text, dir };
  return { text: text === '' || text.endsWith('\n') ? text + rest : `${text}\n${rest}`, dir };
}

const shown = (said: Said): string => (said.text === '' ? '(no output)' : said.text);

function answerOf(ran: Ran, said: Said, timeoutMs: number): ToolResult {
  if (ran.timedOut) return errResult(`Timed out after ${String(timeoutMs / 1000)} s: the command and what it started were stopped.\n${shown(said)}`);
  if (ran.status === 0) return ok(said.text === '' ? '(no output, exit code 0)' : said.text);
  if (ran.status === null) return errResult(`Ended by signal ${ran.signal ?? 'unknown'}.\n${shown(said)}`);
  return errResult(`Exit code ${String(ran.status)}\n${shown(said)}`);
}

async function runNow(host: ComputerHost, command: string, timeoutMs: number, session: ComputerSession): Promise<ToolResult> {
  const out = new Capture(OUTPUT_HEAD, OUTPUT_TAIL);
  const err = new Capture(ERR_HEAD, ERR_TAIL);
  const mark = `metro-folder-${randomBytes(12).toString('hex')}:`;
  try {
    const ran = await host.shell(command, { dir: session.dirIn(host.home), mark }, timeoutMs, out, err);
    const said = saidOf(out, err, mark);
    if (said.dir !== null && !ran.timedOut) session.moveTo(said.dir);
    return answerOf(ran, said, timeoutMs);
  } catch (error) {
    return errResult(`bash: the command could not be started as the agent: ${errMsg(error)}`);
  }
}

export async function runBash(host: ComputerHost, args: Record<string, unknown>, session: ComputerSession): Promise<ToolResult> {
  const command = args.command;
  if (typeof command !== 'string' || command.trim() === '') return errResult('bash: command must be a command to run, as text');
  const background = args.run_in_background ?? false;
  if (typeof background !== 'boolean') return errResult('bash: run_in_background must be true or false');
  if (background) return args.timeout_ms === undefined ? startJob(host, command, session) : errResult('bash: a background job has no timeout_ms; stop it with bash_kill');
  const timeoutMs = timeoutOf(args.timeout_ms);
  return timeoutMs === null ? errResult(`bash: ${TIMEOUT_RULE}`) : runNow(host, command, timeoutMs, session);
}
