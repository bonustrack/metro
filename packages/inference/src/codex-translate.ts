import { createHash } from 'node:crypto';
import { isRecord } from '@metro-labs/core/is-record';
import { inlineImage, partText, resultImages, resultParts, resultText, TOOL_ERROR, type InlineImage } from './text.js';
import { stringOf } from '@metro-labs/http/api-http';
import { budgetLevel } from './effort.js';

const SIGNATURE_PREFIX = 'metro-codex:';
const DEFAULT_EFFORT = 'medium';
const EFFORTS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh']);
const EFFORT_ALIAS: Record<string, string> = { max: 'xhigh' };
const NAME_MAX = 64;
const NAME_RE = /^[a-zA-Z0-9_-]+$/;
const HASH_LEN = 8;

type Item = Record<string, unknown>;

interface TranslateOptions {
  promptCacheKey: string;
  names?: ToolNames;
  unaskedEffort?: string | null;
  breakpoints?: boolean;
}

interface ResponsesRequest {
  model: string;
  instructions?: string;
  input: Item[];
  tools: Item[];
  tool_choice: unknown;
  parallel_tool_calls: boolean;
  reasoning: { effort: string; summary: string };
  store: false;
  stream: true;
  include: string[];
  prompt_cache_key: string;
}


export function codexToolName(name: string): string {
  if (name.length <= NAME_MAX && NAME_RE.test(name)) return name;
  const clean = name.replace(/[^a-zA-Z0-9_-]/g, '_');
  const hash = createHash('sha256').update(name).digest('hex').slice(0, HASH_LEN);
  return `${clean.slice(0, NAME_MAX - HASH_LEN - 1)}_${hash}`;
}

export class ToolNames {
  private readonly original = new Map<string, string>();

  alias(name: string): string {
    const alias = codexToolName(name);
    if (alias !== name) this.original.set(alias, name);
    return alias;
  }

  restore(alias: string): string {
    return this.original.get(alias) ?? alias;
  }
}

function blocksText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(isRecord)
    .filter((block) => block.type === 'text')
    .map((block) => stringOf(block.text))
    .join('\n');
}

export function systemText(system: unknown): string {
  return blocksText(system).trim();
}

export function encodeSignature(item: Item): string {
  return `${SIGNATURE_PREFIX}${Buffer.from(JSON.stringify(item)).toString('base64url')}`;
}

export function decodeSignature(signature: unknown): Item | null {
  if (typeof signature !== 'string' || !signature.startsWith(SIGNATURE_PREFIX)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(signature.slice(SIGNATURE_PREFIX.length), 'base64url').toString('utf8'));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const imagePart = (image: InlineImage): Item => ({ type: 'input_image', image_url: `data:${image.mediaType};base64,${image.data}` });

function userPart(block: Item): Item | null {
  if (block.type === 'text') return { type: 'input_text', text: stringOf(block.text) };
  const image = inlineImage(block);
  return image === null ? null : imagePart(image);
}

function outputPart(part: Item): Item | null {
  const image = inlineImage(part);
  if (image !== null) return imagePart(image);
  const text = partText(part);
  return text === '' ? null : { type: 'input_text', text };
}

function toolOutput(block: Item): string | Item[] {
  if (resultImages(block).length === 0) return resultText(block);
  const parts = resultParts(block).map(outputPart).filter((part): part is Item => part !== null);
  return block.is_error === true ? [{ type: 'input_text', text: TOOL_ERROR }, ...parts] : parts;
}

function userItems(content: unknown): Item[] {
  if (typeof content === 'string') return [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: content }] }];
  if (!Array.isArray(content)) return [];
  const out: Item[] = [];
  let parts: Item[] = [];
  const flush = (): void => {
    if (parts.length > 0) out.push({ type: 'message', role: 'user', content: parts });
    parts = [];
  };
  for (const block of content.filter(isRecord)) {
    if (block.type === 'tool_result') {
      flush();
      out.push({ type: 'function_call_output', call_id: stringOf(block.tool_use_id), output: toolOutput(block) });
      continue;
    }
    const part = userPart(block);
    if (part !== null) parts.push(part);
  }
  flush();
  return out;
}

function assistantItems(content: unknown, names: ToolNames): Item[] {
  if (typeof content === 'string') return [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: content }] }];
  if (!Array.isArray(content)) return [];
  const out: Item[] = [];
  for (const block of content.filter(isRecord)) {
    if (block.type === 'text') out.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: stringOf(block.text) }] });
    else if (block.type === 'tool_use')
      out.push({ type: 'function_call', call_id: stringOf(block.id), name: names.alias(stringOf(block.name)), arguments: JSON.stringify(block.input ?? {}) });
    else if (block.type === 'thinking') {
      const reasoning = decodeSignature(block.signature);
      if (reasoning !== null) out.push({ type: 'reasoning', ...reasoning, summary: [] });
    }
  }
  return out;
}

const BREAKPOINT = { prompt_cache_breakpoint: { mode: 'explicit' } };

function withBreakpoint(parts: Item[]): Item[] | null {
  const last = parts.at(-1);
  return last?.type === 'input_text' && stringOf(last.text) !== '' ? [...parts.slice(0, -1), { ...last, ...BREAKPOINT }] : null;
}

function breakpointAt(item: Item): Item {
  if (item.type === 'function_call_output') {
    const parts = withBreakpoint(typeof item.output === 'string' ? [{ type: 'input_text', text: item.output }] : Array.isArray(item.output) ? item.output.filter(isRecord) : []);
    return parts === null ? item : { ...item, output: parts };
  }
  const parts = withBreakpoint(Array.isArray(item.content) ? item.content.filter(isRecord) : []);
  return parts === null ? item : { ...item, content: parts };
}

function turnEnd(items: Item[]): Item[] {
  const last = items.at(-1);
  return last === undefined ? items : [...items.slice(0, -1), breakpointAt(last)];
}

export function inputItems(messages: unknown, names = new ToolNames(), breakpoints = false): Item[] {
  const out: Item[] = [];
  if (!Array.isArray(messages)) return out;
  for (const message of messages.filter(isRecord)) {
    if (message.role === 'assistant') out.push(...assistantItems(message.content, names));
    else out.push(...(breakpoints ? turnEnd(userItems(message.content)) : userItems(message.content)));
  }
  return out;
}

export function toolItems(tools: unknown, names = new ToolNames()): Item[] {
  if (!Array.isArray(tools)) return [];
  return tools
    .filter(isRecord)
    .filter((tool) => typeof tool.name === 'string' && isRecord(tool.input_schema))
    .map((tool) => ({
      type: 'function',
      name: names.alias(stringOf(tool.name)),
      description: stringOf(tool.description),
      parameters: tool.input_schema,
      strict: false,
    }));
}

export function toolChoiceOf(choice: unknown, names = new ToolNames()): unknown {
  if (!isRecord(choice)) return 'auto';
  if (choice.type === 'any') return 'required';
  if (choice.type === 'none') return 'none';
  if (choice.type === 'tool' && typeof choice.name === 'string') return { type: 'function', name: names.alias(choice.name) };
  return 'auto';
}

function codexEffort(effort: unknown): string | null {
  const named = typeof effort === 'string' ? (EFFORT_ALIAS[effort] ?? effort) : '';
  return EFFORTS.has(named) ? named : null;
}

const configuredEffort = (body: Item): string | null => codexEffort(isRecord(body.output_config) ? body.output_config.effort : undefined);

const budgetEffort = (budget: number, unasked: string | null): string => budgetLevel(budget) ?? codexEffort(unasked) ?? DEFAULT_EFFORT;

export function effortOf(body: Item, unasked: string | null = null): string {
  const configured = configuredEffort(body);
  if (configured !== null) return configured;
  const thinking = isRecord(body.thinking) ? body.thinking : {};
  if (thinking.type === 'disabled') return 'low';
  return budgetEffort(typeof thinking.budget_tokens === 'number' ? thinking.budget_tokens : 0, unasked);
}

export function toResponsesRequest(body: Item, model: string, opts: TranslateOptions): ResponsesRequest {
  const system = systemText(body.system);
  const names = opts.names ?? new ToolNames();
  return {
    model,
    ...(system === '' ? {} : { instructions: system }),
    input: inputItems(body.messages, names, opts.breakpoints === true),
    tools: toolItems(body.tools, names),
    tool_choice: toolChoiceOf(body.tool_choice, names),
    parallel_tool_calls: true,
    reasoning: { effort: effortOf(body, opts.unaskedEffort ?? null), summary: 'auto' },
    store: false,
    stream: true,
    include: ['reasoning.encrypted_content'],
    prompt_cache_key: opts.promptCacheKey,
  };
}
