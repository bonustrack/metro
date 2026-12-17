import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { tool } from '@anthropic-ai/claude-agent-sdk';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

const DESCRIPTION =
  "Run this agent's memory routine now and wait for it to end. A separate run, which has only the memory and the past conversations, reads what happened since the last run and files it into the agent's memory. It can take a while, 50 minutes at most, and the answer is what that run reported. Call it only when you are asked to run the memory routine, as the Memory routine on metro.box does, and never for a guest.";

const RUN_MAX_MS = 55 * 60_000;
const KEPT_MAX = 64 * 1024;
const SHOWN_MAX = 4_000;
const NOT_SET_UP = 'The memory routine is not set up on this server yet, so nothing ran.';
const SILENT = 'The memory routine ended and reported nothing.';

export interface RoutineRun {
  code: number | null;
  output: string;
  errors: string;
}

export type RunRoutine = (launcher: string, home: string) => Promise<RoutineRun>;

export const memoryLauncher = (home: string): string => join(home, '.metro', 'bin', 'memory-routine');

const kept = (text: string, chunk: Buffer): string => (text + chunk.toString('utf8')).slice(-KEPT_MAX);

function launchEnv(home: string): NodeJS.ProcessEnv {
  const user = process.env.USER ?? process.env.LOGNAME;
  return { HOME: home, PATH: '/usr/bin:/bin', ...(user === undefined ? {} : { USER: user, LOGNAME: user }) };
}

export function runLauncher(launcher: string, home: string, maxMs = RUN_MAX_MS): Promise<RoutineRun> {
  return new Promise((resolve) => {
    const child = spawn(launcher, [], { cwd: home, env: launchEnv(home), stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let errors = '';
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      child.kill('SIGTERM');
    }, maxMs);
    child.stdout.on('data', (chunk: Buffer) => {
      output = kept(output, chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      errors = kept(errors, chunk);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: null, output, errors: `${errors}${err.message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: late ? null : (code ?? 1), output, errors });
    });
  });
}

const said = (text: string, isError = false): CallToolResult => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) });

const shown = (text: string): string => text.trim().slice(-SHOWN_MAX);

export function routineAnswer(run: RoutineRun): CallToolResult {
  const output = shown(run.output);
  if (run.code === 0) return said(output === '' ? SILENT : output);
  const why = run.code === null ? 'could not start or did not end in time' : `failed (exit ${String(run.code)})`;
  return said([`The memory routine ${why}.`, output, shown(run.errors)].filter((part) => part !== '').join('\n'), true);
}

export async function memoryRoutineAnswer(home: string, run: RunRoutine = runLauncher): Promise<CallToolResult> {
  const launcher = memoryLauncher(home);
  if (!existsSync(launcher)) return said(NOT_SET_UP, true);
  return routineAnswer(await run(launcher, home));
}

export const memoryRoutineTool = (home: string) =>
  tool('memory_routine', DESCRIPTION, {}, () => memoryRoutineAnswer(home), { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } });
