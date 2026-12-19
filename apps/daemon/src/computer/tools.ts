import { log } from '@metro-labs/core/log';
import { errResult } from '../mcp/ctx.js';
import type { ToolDef } from '../mcp/tool-def.js';
import { BASH_DEFAULT_MS, BASH_MAX_MS, OUTPUT_HEAD, OUTPUT_TAIL, runBash } from './bash.js';
import { editFileTool, FILE_MAX, LINE_MAX, READ_BYTES, READ_LINES, readFileTool, writeFileTool } from './files.js';
import { agentComputer, type ComputerHost } from './host.js';
import { bashKillTool, bashOutputTool } from './job-tools.js';
import { JOB_HEAD, JOB_TAIL, JOBS_LIVE_MAX } from './jobs.js';
import { IMAGE_MAX, PDF_MAX, type ComputerResult } from './media.js';
import type { ComputerSession } from './session.js';

export const NO_AGENT_USER =
  'The computer tools run only as the agent user, and this machine has none, so nothing ran. Metro never runs them as its own user.';

const JOB_ID = { type: 'string', description: 'The id bash answered when it started the job, like job-1.' };

const PATH_PROPERTY = { type: 'string', description: "Absolute, or relative to the agent's home folder (~/ works too)." };

export const COMPUTER_DEFS: ToolDef[] = [
  {
    name: 'bash',
    description:
      "Run a bash command on the agent's computer, as the agent user, and get its output (stdout and stderr together) and exit code. " +
      "Each call is a new shell that starts in the folder the last call of this session ended in (the agent's home at first): cd carries to the next call, variables do not. " +
      `timeout_ms is ${String(BASH_DEFAULT_MS)} (2 minutes) by default and ${String(BASH_MAX_MS)} at most; then the command and what it started are stopped. ` +
      `Output over ${String(OUTPUT_HEAD + OUTPUT_TAIL)} bytes keeps its start and its end and says what was cut. Nothing is read from stdin. ` +
      'With run_in_background true the command starts as a job, with no time limit, and the answer is its id at once: read what it prints with bash_output ' +
      `and stop it with bash_kill. Use it for long work, like a video export. At most ${String(JOBS_LIVE_MAX)} jobs run at once in a session, ` +
      'and they stop when the session closes.',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'The bash command to run.' },
        timeout_ms: { type: 'integer', minimum: 1000, maximum: BASH_MAX_MS, description: `Milliseconds before the command is stopped, ${String(BASH_DEFAULT_MS)} by default.` },
        run_in_background: { type: 'boolean', description: 'Start the command as a background job and answer its id at once, false by default.' },
      },
      required: ['command'],
    },
    group: 'write',
    destructive: true,
  },
  {
    name: 'read_file',
    description:
      "Read a file on the agent's computer, as the agent user. A text file comes as numbered lines from offset (a line number, 1 by default), " +
      `at most limit lines (${String(READ_LINES)} by default and at most), lines over ${String(LINE_MAX)} characters cut, ` +
      `at most ${String(READ_BYTES)} bytes a call; the answer says where to read on. ` +
      `A .png, .jpg, .gif or .webp image (up to ${String(IMAGE_MAX)} bytes) comes back as the image, and a .pdf (up to ${String(PDF_MAX)} bytes) as the document. ` +
      'Folders and other binary files are refused: use bash for them.',
    inputSchema: {
      type: 'object',
      properties: {
        path: PATH_PROPERTY,
        offset: { type: 'integer', minimum: 1, description: 'The line to start at, 1 by default.' },
        limit: { type: 'integer', minimum: 1, maximum: READ_LINES, description: `How many lines to read, ${String(READ_LINES)} by default.` },
      },
      required: ['path'],
    },
    group: 'read',
  },
  {
    name: 'write_file',
    description:
      "Write a text file on the agent's computer, as the agent user, replacing it whole if it exists (its mode is kept, and a link is followed). " +
      `Missing folders are made. At most ${String(FILE_MAX)} bytes. To change part of a file, use edit_file.`,
    inputSchema: {
      type: 'object',
      properties: {
        path: PATH_PROPERTY,
        content: { type: 'string', description: 'The whole new content of the file.' },
      },
      required: ['path', 'content'],
    },
    group: 'write',
  },
  {
    name: 'edit_file',
    description:
      "Replace exact text in a text file on the agent's computer, as the agent user. old_string must be in the file exactly once, " +
      'unless replace_all is true; when it is missing or not unique the call fails and nothing changes (add surrounding lines to make it unique).',
    inputSchema: {
      type: 'object',
      properties: {
        path: PATH_PROPERTY,
        old_string: { type: 'string', description: 'The exact text to replace, whitespace included.' },
        new_string: { type: 'string', description: 'The text to put in its place.' },
        replace_all: { type: 'boolean', description: 'Replace every occurrence, false by default.' },
      },
      required: ['path', 'old_string', 'new_string'],
    },
    group: 'write',
  },
  {
    name: 'bash_output',
    description:
      'Read what a background job started with bash run_in_background printed since the last read, and whether it still runs or how it ended. ' +
      `Each read keeps the first ${String(JOB_HEAD)} and the last ${String(JOB_TAIL)} bytes of the new output and says what was cut.`,
    inputSchema: { type: 'object', properties: { job_id: JOB_ID }, required: ['job_id'] },
    group: 'read',
  },
  {
    name: 'bash_kill',
    description: 'Stop a background job and everything it started, then answer what it printed since the last read and how it ended.',
    inputSchema: { type: 'object', properties: { job_id: JOB_ID }, required: ['job_id'] },
    group: 'write',
    destructive: true,
  },
];

export const COMPUTER_TOOLS: ReadonlySet<string> = new Set(COMPUTER_DEFS.map((def) => def.name));

type Handler = (host: ComputerHost, args: Record<string, unknown>, session: ComputerSession) => Promise<ComputerResult>;

const HANDLERS = new Map<string, Handler>([
  ['bash', runBash],
  ['read_file', readFileTool],
  ['write_file', writeFileTool],
  ['edit_file', editFileTool],
  ['bash_output', bashOutputTool],
  ['bash_kill', bashKillTool],
]);

export async function runComputerTool(
  name: string,
  args: Record<string, unknown>,
  session: ComputerSession,
  host: ComputerHost | null = agentComputer(),
): Promise<ComputerResult> {
  const handler = HANDLERS.get(name);
  if (handler === undefined) return errResult(`unknown tool: ${name}`);
  if (host === null) return errResult(NO_AGENT_USER);
  const started = Date.now();
  const result = await handler(host, args, session);
  log.debug({ tool: name, ms: Date.now() - started, ok: result.isError !== true }, 'computer: tool call');
  return result;
}
