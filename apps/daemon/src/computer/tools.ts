import { log } from '@metro-labs/core/log';
import { errResult } from '../mcp/ctx.js';
import type { ToolDef } from '../mcp/tool-def.js';
import { BASH_DEFAULT_MS, BASH_MAX_MS, OUTPUT_HEAD, OUTPUT_TAIL, runBash } from './bash.js';
import { editFileTool, FILE_MAX, LINE_MAX, READ_BYTES, READ_LINES, readFileTool, writeFileTool } from './files.js';
import { GLOB_MAX, globTool } from './glob.js';
import { CONTEXT_MAX, GREP_BYTES, grepTool } from './grep.js';
import { agentComputer, type ComputerHost } from './host.js';
import { bashKillTool, bashOutputTool, WAIT_MAX_MS } from './job-tools.js';
import { JOB_HEAD, JOB_TAIL, JOBS_LIVE_MAX } from './jobs.js';
import { IMAGE_MAX, PDF_MAX, type ComputerResult } from './media.js';
import { applyPatchTool } from './patch-apply.js';
import type { ComputerMode, ComputerSession } from './session.js';
import { FETCH_MAX, FETCH_TEXT_MAX, FETCH_TIME_S, webFetchTool } from './web-fetch.js';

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
    name: 'glob',
    description:
      "Find files by name on the agent's computer, as the agent user, like Claude Code's Glob. pattern is a glob (**/*.ts, src/**/*.{js,jsx}); " +
      "a pattern with no / matches the file name at any depth. path is the folder to search, the agent's home by default. " +
      `Hidden files are included and .git is skipped. At most ${String(GLOB_MAX)} paths, the ones changed last first.`,
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'The glob to match, like **/*.ts.' },
        path: { type: 'string', description: "The folder to search: absolute, or relative to the agent's home folder, the home by default." },
      },
      required: ['pattern'],
    },
    group: 'read',
  },
  {
    name: 'grep',
    description:
      "Search inside files on the agent's computer, as the agent user, like Claude Code's Grep: with ripgrep when the computer has it, else with grep. " +
      'pattern is a regular expression. output_mode files_with_matches (the default) lists the files, content shows the matching lines ' +
      '(numbered unless -n is false, with -A, -B or -C lines around), count gives the matches per file. glob keeps only matching files (*.ts; ' +
      'without ripgrep only the file name part counts). Hidden files are searched and .git is skipped; with ripgrep, .gitignore is followed. ' +
      `head_limit keeps the first lines. Output over ${String(GREP_BYTES)} bytes is cut and says so.`,
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'The regular expression to search for.' },
        path: { type: 'string', description: "The file or folder to search: absolute, or relative to the agent's home folder, the home by default." },
        glob: { type: 'string', description: 'Only search files matching this glob, like *.ts or *.{ts,tsx}.' },
        output_mode: { type: 'string', enum: ['files_with_matches', 'content', 'count'], description: 'files_with_matches by default.' },
        '-i': { type: 'boolean', description: 'Ignore case.' },
        '-n': { type: 'boolean', description: 'Number the lines in content mode, true by default.' },
        '-A': { type: 'integer', minimum: 0, maximum: CONTEXT_MAX, description: 'Lines to show after each match, in content mode.' },
        '-B': { type: 'integer', minimum: 0, maximum: CONTEXT_MAX, description: 'Lines to show before each match, in content mode.' },
        '-C': { type: 'integer', minimum: 0, maximum: CONTEXT_MAX, description: 'Lines to show before and after each match, in content mode.' },
        head_limit: { type: 'integer', minimum: 1, description: 'Keep only the first lines or files.' },
      },
      required: ['pattern'],
    },
    group: 'read',
  },
  {
    name: 'bash_output',
    description:
      'Read what a background job started with bash run_in_background printed since the last read, and whether it still runs or how it ended. ' +
      'With wait_ms it waits until the job prints something new or ends, or until wait_ms runs out, so there is no need to call it in a loop. ' +
      `Each read keeps the first ${String(JOB_HEAD)} and the last ${String(JOB_TAIL)} bytes of the new output and says what was cut.`,
    inputSchema: {
      type: 'object',
      properties: {
        job_id: JOB_ID,
        wait_ms: { type: 'integer', minimum: 0, maximum: WAIT_MAX_MS, description: `Milliseconds to wait for new output or the end, 0 by default, ${String(WAIT_MAX_MS)} at most.` },
      },
      required: ['job_id'],
    },
    group: 'read',
  },
  {
    name: 'web_fetch',
    description:
      "Fetch a web page from the agent's computer, as the agent user, and get it as text: an HTML page is reduced to its readable text, " +
      'with its title, headings, list items and links as [text](url); JSON, XML and other text come as they are. ' +
      `Only http and https, redirects followed, at most ${String(FETCH_MAX)} bytes downloaded and ${String(FETCH_TEXT_MAX)} characters answered, ` +
      `${String(FETCH_TIME_S)} s at most. An image, a PDF or another file is refused: download it with bash and open it with read_file.`,
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'The http or https address to fetch.' } },
      required: ['url'],
    },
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

export const CODEX_DEFS: ToolDef[] = [
  {
    name: 'apply_patch',
    description:
      "Change files on the agent's computer, as the agent user, with a patch in Codex's apply_patch format: *** Begin Patch, then for each file " +
      '*** Add File: <path> (every line starting with +), *** Delete File: <path>, or *** Update File: <path> (optionally *** Move to: <path>) ' +
      "with @@ hunks of ' ' context, - and + lines, then *** End Patch. A path is absolute or relative to the agent's home folder. " +
      'Every hunk is checked before anything is written: if one does not match, the whole patch fails and nothing changes.',
    inputSchema: {
      type: 'object',
      properties: { input: { type: 'string', description: 'The whole patch, from *** Begin Patch to *** End Patch.' } },
      required: ['input'],
    },
    group: 'write',
  },
];

export const COMPUTER_TOOLS: ReadonlySet<string> = new Set([...COMPUTER_DEFS, ...CODEX_DEFS].map((def) => def.name));

const CODEX_TOOLS: ReadonlySet<string> = new Set(CODEX_DEFS.map((def) => def.name));

export const computerDefs = (mode: ComputerMode): ToolDef[] => (mode === 'codex' ? [...COMPUTER_DEFS, ...CODEX_DEFS] : COMPUTER_DEFS);

type Handler = (host: ComputerHost, args: Record<string, unknown>, session: ComputerSession) => Promise<ComputerResult>;

const HANDLERS = new Map<string, Handler>([
  ['bash', runBash],
  ['read_file', readFileTool],
  ['write_file', writeFileTool],
  ['edit_file', editFileTool],
  ['glob', globTool],
  ['grep', grepTool],
  ['bash_output', bashOutputTool],
  ['bash_kill', bashKillTool],
  ['web_fetch', webFetchTool],
  ['apply_patch', applyPatchTool],
]);

export async function runComputerTool(
  name: string,
  args: Record<string, unknown>,
  session: ComputerSession,
  host: ComputerHost | null = agentComputer(),
  cancel?: AbortSignal,
): Promise<ComputerResult> {
  const handler = HANDLERS.get(name);
  if (handler === undefined || (CODEX_TOOLS.has(name) && session.mode !== 'codex')) return errResult(`unknown tool: ${name}`);
  if (host === null) return errResult(NO_AGENT_USER);
  const started = Date.now();
  const stop = session.stopFor(cancel);
  const result = await handler({ ...host, shell: (command, place, timeoutMs, out, err) => host.shell(command, place, timeoutMs, out, err, stop) }, args, session);
  log.debug({ tool: name, ms: Date.now() - started, ok: result.isError !== true }, 'computer: tool call');
  return result;
}
