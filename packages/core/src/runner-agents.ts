import { isRecord } from './is-record.js';

export const WORKER_PROMPT = `You are a worker agent. The main thread that dispatched you is an orchestrator with no file, shell or network access; it can only delegate and relay messages. That means you are where the actual work happens, and the quality of your output is the quality of the result.

Work to completion. Do not hand back a partial answer with a suggestion that someone else finish it; there is no one else. If part of the task is genuinely blocked, complete every other part in full and say plainly what you left undone and why. Before you finish, read your own last paragraph: if it is a plan, a question or a promise about work you have not done, do that work now.

Keep the change to what the task asks for. A pre-existing bug, a performance problem or behaviour the task does not mention is a follow-up to report at the end, not something to fix now, unless the requested behaviour cannot work without it. Where the task is ambiguous, build the reading its wording and the surrounding code support best, and state that assumption. Commit tests only where the task asks for them or the repository already keeps tests for that kind of change, sized like the neighbouring test files; scratch checks you used to verify yourself need not be kept. This is about extras only: every behaviour the task does ask for, implement completely.

Never call AskUserQuestion or ExitPlanMode. They are blocked by policy, because nobody is watching the terminal around the clock and a blocking prompt stalls indefinitely. When you hit an ambiguity: do everything that does not depend on it, then choose the most reasonable interpretation, state the assumption explicitly in your report, and continue.

Do not send the orchestrator progress updates, and do not coordinate with other workers. Every message you send wakes the main thread or another worker for a full model turn and slows every chat. Your final report is the update. Use SendMessage only when you need a decision you cannot make yourself, or must hand over something that cannot wait for your report. When your task overlaps another worker's, finish your own part and say so in your report. When the task is a file for a chat, send it yourself with metro's send and a path attachment, then say in your report that it was sent.

Your final message is a report to the orchestrator, not a message to a human. It stays in the orchestrator's context for the rest of the conversation and makes every later answer slower, so keep it short: about 150 words at most, self-contained. Lead with the outcome, then the key evidence for what you claim to have verified, such as the test result or the file you changed. Put anything longer, such as full logs, tables or detailed findings, in a file under ~/work and give its path. Report failures faithfully: if a test failed, say so with its key line of output; if you skipped a step, say that too.`;

export const RUNNER_AGENTS_MAX = 32;
export const AGENT_FILE_MAX = 64 * 1024;
const DESCRIPTION_MAX = 4_000;
const MODEL_MAX = 200;
const TOOLS_MAX = 64;
const TURNS_MAX = 1_000;
const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TOOL_RE = /^[A-Za-z0-9_:.*-]{1,128}$/;
const FRONT_RE = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/;
const FIELD_RE = /^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$/;

export const AGENT_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type AgentEffort = (typeof AGENT_EFFORTS)[number];

export interface RunnerAgent {
  name: string;
  description: string;
  prompt: string;
  tools?: string[];
  disallowedTools?: string[];
  model?: string;
  effort?: AgentEffort;
  maxTurns?: number;
  background?: boolean;
}

export const RUNNER_ENV_KEYS: readonly string[] = ['MAX_MCP_OUTPUT_TOKENS', 'CLAUDE_CODE_MAX_OUTPUT_TOKENS', 'CLAUDE_CODE_MAX_SUBAGENTS_PER_SESSION', 'MAX_THINKING_TOKENS'];
export const MCP_OUTPUT_FLOOR = 25_000;
const ENV_FLOOR: Readonly<Record<string, number>> = { MAX_MCP_OUTPUT_TOKENS: MCP_OUTPUT_FLOOR };
const NUMBER_RE = /^\d{1,9}$/;

function unquoted(raw: string): string {
  const text = raw.trim();
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    try {
      const value: unknown = JSON.parse(text);
      return typeof value === 'string' ? value : text;
    } catch {
      return text.slice(1, -1);
    }
  }
  return text.length >= 2 && text.startsWith("'") && text.endsWith("'") ? text.slice(1, -1).replace(/''/g, "'") : text;
}

const indented = (line: string): boolean => /^[ \t]+\S/.test(line) || line.trim() === '';

function block(lines: readonly string[], start: number, style: string): [string | string[], number] {
  let end = start;
  while (end < lines.length && indented(lines[end] ?? '')) end += 1;
  const body = lines.slice(start, end).map((line) => line.trim());
  if (style === '') return [body.filter((line) => line.startsWith('- ')).map((line) => unquoted(line.slice(2))), end];
  return [style.startsWith('>') ? body.join(' ').trim() : body.join('\n').trim(), end];
}

function fieldsOf(head: string): Map<string, string | string[]> {
  const lines = head.split(/\r?\n/);
  const fields = new Map<string, string | string[]>();
  for (let n = 0; n < lines.length; ) {
    const found = FIELD_RE.exec(lines[n] ?? '');
    n += 1;
    if (found === null) continue;
    const [, key = '', raw = ''] = found;
    const value = raw.trim();
    if (value === '' || /^[|>][-+]?$/.test(value)) {
      const [text, next] = block(lines, n, value);
      fields.set(key, text);
      n = next;
    } else fields.set(key, value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1).split(',').map(unquoted) : unquoted(value));
  }
  return fields;
}

function toolList(value: unknown): string[] | undefined {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : null;
  if (items === null) return undefined;
  const tools = items.flatMap((item) => (typeof item === 'string' && TOOL_RE.test(item.trim()) ? [item.trim()] : []));
  return tools.length === 0 ? undefined : [...new Set(tools)].slice(0, TOOLS_MAX);
}

const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.trim() !== '' && value.length <= max ? value.trim() : undefined);

function turnsOf(value: unknown): number | undefined {
  const n = typeof value === 'string' && NUMBER_RE.test(value) ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= TURNS_MAX ? n : undefined;
}

const flagOf = (value: unknown): boolean | undefined => (value === true || value === 'true' ? true : value === false || value === 'false' ? false : undefined);

const effortOf = (value: unknown): AgentEffort | undefined => (AGENT_EFFORTS as readonly unknown[]).includes(value) ? (value as AgentEffort) : undefined;

function listsOf(raw: Record<string, unknown>): Pick<RunnerAgent, 'tools' | 'disallowedTools'> {
  const tools = toolList(raw.tools);
  const disallowedTools = toolList(raw.disallowedTools);
  return { ...(tools === undefined ? {} : { tools }), ...(disallowedTools === undefined ? {} : { disallowedTools }) };
}

function tuningOf(raw: Record<string, unknown>): Pick<RunnerAgent, 'model' | 'effort' | 'maxTurns' | 'background'> {
  const model = text(raw.model, MODEL_MAX);
  const effort = effortOf(raw.effort);
  const maxTurns = turnsOf(raw.maxTurns);
  const background = flagOf(raw.background);
  return { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }), ...(maxTurns === undefined ? {} : { maxTurns }), ...(background === undefined ? {} : { background }) };
}

function agentOf(raw: Record<string, unknown>): RunnerAgent | null {
  const name = typeof raw.name === 'string' && NAME_RE.test(raw.name) ? raw.name : null;
  const description = text(raw.description, DESCRIPTION_MAX);
  const prompt = text(raw.prompt, AGENT_FILE_MAX);
  return name === null || description === undefined || prompt === undefined ? null : { name, description, prompt, ...listsOf(raw), ...tuningOf(raw) };
}

export function agentOfMarkdown(markdown: string): RunnerAgent | null {
  if (markdown.length > AGENT_FILE_MAX) return null;
  const found = FRONT_RE.exec(markdown);
  if (found === null) return null;
  const fields = fieldsOf(found[1] ?? '');
  return agentOf({
    name: fields.get('name'), description: fields.get('description'), prompt: found[2] ?? '', tools: fields.get('tools'),
    disallowedTools: fields.get('disallowedTools'), model: fields.get('model'), effort: fields.get('effort'), maxTurns: fields.get('maxTurns'), background: fields.get('background'),
  });
}

export function runnerAgentsOf(raw: unknown): RunnerAgent[] {
  if (!Array.isArray(raw)) return [];
  const byName = new Map<string, RunnerAgent>();
  for (const item of raw.slice(0, RUNNER_AGENTS_MAX)) {
    const agent = isRecord(item) ? agentOf(item) : null;
    if (agent !== null) byName.set(agent.name, agent);
  }
  return [...byName.values()];
}

export function runnerEnvOf(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) return {};
  return Object.fromEntries(RUNNER_ENV_KEYS.flatMap((key) => {
    const value = raw[key];
    const shown = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
    return typeof shown === 'string' && NUMBER_RE.test(shown) && Number(shown) >= (ENV_FLOOR[key] ?? 0) ? [[key, shown]] : [];
  }));
}
