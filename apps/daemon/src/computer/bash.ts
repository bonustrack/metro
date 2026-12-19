import type { ToolResult } from '@metro-labs/core/stations/types';
import { errMsg } from '@metro-labs/core/log';
import { errResult, ok } from '../mcp/ctx.js';
import type { ComputerHost } from './host.js';
import { Capture, type Ran } from './run.js';

export const BASH_DEFAULT_MS = 120_000;
export const BASH_MAX_MS = 600_000;
export const OUTPUT_HEAD = 20_000;
export const OUTPUT_TAIL = 10_000;

const TIMEOUT_RULE = `timeout_ms must be a whole number of milliseconds from 1000 to ${String(BASH_MAX_MS)}`;

function timeoutOf(raw: unknown): number | null {
  if (raw === undefined || raw === null) return BASH_DEFAULT_MS;
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1000 && raw <= BASH_MAX_MS ? raw : null;
}

const shown = (out: Capture): string => (out.total === 0 ? '(no output)' : out.text());

function answerOf(ran: Ran, out: Capture, timeoutMs: number): ToolResult {
  if (ran.timedOut) return errResult(`Timed out after ${String(timeoutMs / 1000)} s: the command and what it started were stopped.\n${shown(out)}`);
  if (ran.status === 0) return ok(out.total === 0 ? '(no output, exit code 0)' : out.text());
  if (ran.status === null) return errResult(`Ended by signal ${ran.signal ?? 'unknown'}.\n${shown(out)}`);
  return errResult(`Exit code ${String(ran.status)}\n${shown(out)}`);
}

export async function runBash(host: ComputerHost, args: Record<string, unknown>): Promise<ToolResult> {
  const command = args.command;
  if (typeof command !== 'string' || command.trim() === '') return errResult('bash: command must be a command to run, as text');
  const timeoutMs = timeoutOf(args.timeout_ms);
  if (timeoutMs === null) return errResult(`bash: ${TIMEOUT_RULE}`);
  const out = new Capture(OUTPUT_HEAD, OUTPUT_TAIL);
  try {
    return answerOf(await host.shell(command, timeoutMs, out), out, timeoutMs);
  } catch (err) {
    return errResult(`bash: the command could not be started as the agent: ${errMsg(err)}`);
  }
}
