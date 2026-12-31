import { CHAT_PARTS_MAX, chatName, clip, PART_TEXT_MAX, TOOL_TEXT_MAX, WORKER_ID_RE, type ChatPart, type ToolPart } from './chat.js';
import { isRecord } from './is-record.js';
import { isBrowserTool } from './browser.js';

export const HANDBACK = 'SubagentHandback';

export const blocksOf = (message: unknown): Record<string, unknown>[] =>
  isRecord(message) && Array.isArray(message.content) ? message.content.filter(isRecord) : [];

export const inputText = (input: unknown): string => (input === undefined || (isRecord(input) && Object.keys(input).length === 0) ? '' : clip(JSON.stringify(input), TOOL_TEXT_MAX));

export function resultText(content: unknown): string {
  if (typeof content === 'string') return clip(content, TOOL_TEXT_MAX);
  if (!Array.isArray(content)) return '';
  const texts = content.map((block: unknown) => (isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? block.text : isRecord(block) ? `[${String(block.type)}]` : ''));
  return clip(texts.join('\n'), TOOL_TEXT_MAX);
}

function blockText(block: Record<string, unknown>): string | null {
  const text = block.type === 'text' ? block.text : block.type === 'tool_use' && block.name === HANDBACK && isRecord(block.input) ? block.input.message : undefined;
  return typeof text === 'string' && text.trim() !== '' ? clip(text, PART_TEXT_MAX) : null;
}

const isStep = (block: Record<string, unknown>): block is Record<string, unknown> & { id: string; name: string } =>
  block.type === 'tool_use' && block.name !== HANDBACK && typeof block.id === 'string' && typeof block.name === 'string';

const WORKER_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);

function startedAt(line: Record<string, unknown>, tool: string): Pick<ToolPart, 'since'> {
  const at = WORKER_TOOLS.has(tool) && typeof line.timestamp === 'string' ? Date.parse(line.timestamp) : Number.NaN;
  return Number.isSafeInteger(at) && at > 0 ? { since: at } : {};
}

function assistantParts(line: Record<string, unknown>, parts: ChatPart[], tools: Map<string, number>): void {
  for (const block of blocksOf(line.message)) {
    const text = blockText(block);
    if (text !== null) parts.push({ type: 'text', text });
    else if (isStep(block)) {
      tools.set(block.id, parts.length);
      parts.push({ type: 'tool', id: chatName(block.id), name: chatName(block.name), input: isBrowserTool(block.name) ? '' : inputText(block.input), result: null, ok: null, ...startedAt(line, block.name) });
    }
  }
}

function startedWorker(line: Record<string, unknown>): { worker: string } | Record<string, never> {
  const id = isRecord(line.toolUseResult) ? line.toolUseResult.agentId : undefined;
  return typeof id === 'string' && WORKER_ID_RE.test(id) ? { worker: id } : {};
}

function toolResults(line: Record<string, unknown>, parts: ChatPart[], tools: Map<string, number>): void {
  for (const block of blocksOf(line.message)) {
    const n = block.type === 'tool_result' && typeof block.tool_use_id === 'string' ? tools.get(block.tool_use_id) : undefined;
    const part: ChatPart | undefined = n === undefined ? undefined : parts[n];
    if (n !== undefined && part?.type === 'tool') parts[n] = { ...part, result: isBrowserTool(part.name) ? null : resultText(block.content), ok: block.is_error !== true, ...startedWorker(line) } satisfies ToolPart;
  }
}

export function workerParts(lines: readonly Record<string, unknown>[]): ChatPart[] {
  const parts: ChatPart[] = [];
  const tools = new Map<string, number>();
  for (const line of lines) {
    if (line.type === 'assistant') assistantParts(line, parts, tools);
    else if (line.type === 'user') toolResults(line, parts, tools);
  }
  return parts.slice(-CHAT_PARTS_MAX);
}
