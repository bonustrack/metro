import { isRecord } from './is-record.js';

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
