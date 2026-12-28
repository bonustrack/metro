import { WORKER_OPTIONS_TOOL, WORKER_START_TOOL, WORKER_STOP_TOOL, WORKER_TASK_MAX, WORKER_TITLE_MAX, WORKERS_PER_CHAT, workerStarted } from '@metro-labs/core/chat-workers';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import type { ToolResult } from '@metro-labs/core/stations/types';
import { ApiError } from '@metro-labs/http/api-error';
import { errResult, ok } from './ctx.js';
import type { ToolDef } from './tool-def.js';

export interface WorkerCall {
  stream: string;
  by: string;
}

export interface WorkerToolsHost {
  chatOf: (stream: string) => string | null;
  options: (call: WorkerCall & { chat: string }, query: string, offset: number) => Promise<Record<string, unknown>>;
  start: (call: WorkerCall & { chat: string }, ask: { title: string; task: string; model: string }) => Promise<{ id: string; choice: string }>;
  stop: (chat: string, worker: string) => boolean;
}

export const WORKER_TOOL_DEFS: ToolDef[] = [
  {
    name: WORKER_OPTIONS_TOOL,
    description: 'Find the Gemini and ChatGPT models worker_start can run a worker on, whatever model this chat uses. With no query you get the best of each family first. Search by name, family or provider. Copy a choice exactly.',
    group: 'read',
    inputSchema: { type: 'object', properties: { query: { type: 'string', maxLength: 300 }, offset: { type: 'integer', minimum: 0 } } },
  },
  {
    name: WORKER_START_TOOL,
    description: `Start a worker on a Gemini model (it runs in Antigravity) or a ChatGPT model (it runs in Codex), whatever model this chat uses. It has your computer and your tools, but it knows nothing of this chat: put everything it needs in the prompt. This answers at once; the worker's report comes later as a turn of its own. ${String(WORKERS_PER_CHAT)} at once per chat.`,
    group: 'write',
    inputSchema: {
      type: 'object',
      required: ['description', 'prompt', 'model'],
      properties: {
        description: { type: 'string', description: `What the worker does, in a few words (${String(WORKER_TITLE_MAX)} characters at most). People see it.` },
        prompt: { type: 'string', description: 'The whole task, with every path, fact and rule it needs, and what its report must hold.' },
        model: { type: 'string', description: 'The exact choice from worker_options, like gemini:<id> or codex:<id>.' },
      },
    },
  },
  {
    name: WORKER_STOP_TOOL,
    description: 'Stop a worker that worker_start started in this chat. It sends no report.',
    group: 'write',
    inputSchema: { type: 'object', required: ['worker'], properties: { worker: { type: 'string', description: 'The id worker_start gave.' } } },
  },
];

export const WORKER_TOOLS: ReadonlySet<string> = new Set(WORKER_TOOL_DEFS.map((def) => def.name));

const NO_CHAT = 'Workers are started by a chat that is open on this server, never by a worker or a private chat.';
const NO_ASKER = 'Metro cannot tell which one person this work is for, so it starts no worker. It works in a turn that answers one member of the organization.';
const NO_WORKER = 'No worker with this id runs in this chat.';
const FAILED = 'Metro could not do this right now. Try again later.';

const START_ARGS = '{"description": "<a few words>", "prompt": "<the whole task>", "model": "<choice>"}';
const STOP_ARGS = '{"worker": "<id>"}';

let host: WorkerToolsHost | null = null;

export function setWorkerToolsHost(next: WorkerToolsHost | null): void {
  host = next;
}

const str = (raw: unknown): string => (typeof raw === 'string' ? raw.trim() : '');

const optionLine = (row: Record<string, unknown>): string => `- ${str(row.choice)}: ${str(row.name)}${str(row.unavailable) === '' ? '' : ` (not available now: ${str(row.unavailable)})`}`;

function optionsText(found: Record<string, unknown>): string {
  const rows = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter(isRecord).map(optionLine) : []);
  const leaders = rows(found.leaders);
  const matches = rows(found.matches);
  const notes = Array.isArray(found.notes) ? found.notes.filter((note): note is string => typeof note === 'string') : [];
  if (matches.length === 0) return ['No Gemini or ChatGPT model matches. The organization may have no such account on its Gateway page.', ...notes].join('\n');
  return [
    ...(leaders.length === 0 ? [] : ['The best of each family:', ...leaders, '']),
    'Models:', ...matches,
    ...(typeof found.next === 'number' ? [`More with offset ${String(found.next)}.`] : []),
    ...notes,
    `Start one with ${WORKER_START_TOOL} ${START_ARGS}.`,
  ].join('\n');
}

const taskRefusal = (title: string, task: string, model: string): string | null => {
  if (title === '' || task === '' || model === '') return `description, prompt and model are all needed. Call it with ${START_ARGS}.`;
  if (title.length > WORKER_TITLE_MAX) return `description is ${String(WORKER_TITLE_MAX)} characters at most.`;
  return task.length > WORKER_TASK_MAX ? `prompt is ${String(WORKER_TASK_MAX)} characters at most. Write the long part to a file and name its path.` : null;
};

async function startWorker(args: Record<string, unknown>, call: WorkerCall & { chat: string }, using: WorkerToolsHost): Promise<ToolResult> {
  const [title, task, model] = [str(args.description), str(args.prompt), str(args.model)];
  const refusal = taskRefusal(title, task, model);
  if (refusal !== null) return errResult(refusal);
  const { id, choice } = await using.start(call, { title, task, model });
  return ok(workerStarted(id, choice));
}

async function answerOf(name: string, args: Record<string, unknown>, call: WorkerCall & { chat: string }, using: WorkerToolsHost): Promise<ToolResult> {
  if (name === WORKER_START_TOOL) return startWorker(args, call, using);
  if (name === WORKER_STOP_TOOL && str(args.worker) === '') return errResult(`worker is missing. Call it with ${STOP_ARGS}.`);
  if (name === WORKER_STOP_TOOL) return using.stop(call.chat, str(args.worker)) ? ok('The worker is stopping. It sends no report.') : errResult(NO_WORKER);
  return ok(optionsText(await using.options(call, str(args.query), typeof args.offset === 'number' ? args.offset : 0)));
}

export async function runWorkerTool(name: string, args: Record<string, unknown>, stream: string, askers: readonly string[]): Promise<ToolResult> {
  const using = host;
  const chat = using?.chatOf(stream) ?? null;
  if (using === null || chat === null) return errResult(NO_CHAT);
  const [by] = askers;
  if (by === undefined || askers.length !== 1) return errResult(NO_ASKER);
  try {
    return await answerOf(name, args, { stream, by, chat }, using);
  } catch (err) {
    log.warn({ tool: name, chat, err: errMsg(err) }, 'chat: a worker tool failed');
    return errResult(err instanceof ApiError ? err.message : FAILED);
  }
}
