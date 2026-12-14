import { isRecord } from './is-record.js';

export const TEXT_CAP = 20_000;
export const RESULT_CAP = 8_000;
export const INPUT_CAP = 4_000;
const TITLE_CHARS = 120;
const NOISE = ['<task-notification>', '<system-reminder>', '<local-command', '<command-name>'];

export type Block =
  | { kind: 'text'; text: string }
  | { kind: 'tool_use'; name: string; input: string }
  | { kind: 'tool_result'; text: string; isError: boolean }
  | { kind: 'thinking' }
  | { kind: 'image' };

export interface TranscriptEntry {
  uuid: string;
  at: string | null;
  role: 'user' | 'assistant';
  blocks: Block[];
}

export interface ToolCall {
  name: string;
  input: string;
  result: string | null;
  isError: boolean;
  calledAt: string | null;
  answeredAt: string | null;
}

export const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

export const cap = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}\n… (${String(text.length - max)} more characters)` : text;

export function parseLines(text: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (isRecord(parsed)) out.push(parsed);
    } catch {
      continue;
    }
  }
  return out;
}

export function firstLineIsJson(text: string): boolean {
  const first = text.split('\n').find((line) => line.trim() !== '');
  if (first === undefined) return false;
  try {
    return isRecord(JSON.parse(first));
  } catch {
    return false;
  }
}

export function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => (isRecord(b) && b.type === 'text' ? (str(b.text) ?? '') : ''))
    .filter((t) => t !== '')
    .join('\n');
}

function textBlock(raw: Record<string, unknown>): Block | null {
  const text = str(raw.text);
  if (text === null || NOISE.some((n) => text.startsWith(n))) return null;
  return { kind: 'text', text: cap(text, TEXT_CAP) };
}

const BLOCKS: Record<string, (raw: Record<string, unknown>) => Block | null> = {
  text: textBlock,
  tool_use: (raw) => ({
    kind: 'tool_use',
    name: str(raw.name) ?? 'tool',
    input: cap(JSON.stringify(raw.input ?? {}, null, 1), INPUT_CAP),
  }),
  tool_result: (raw) => ({
    kind: 'tool_result',
    text: cap(resultText(raw.content), RESULT_CAP),
    isError: raw.is_error === true,
  }),
  thinking: () => ({ kind: 'thinking' }),
  image: () => ({ kind: 'image' }),
};

function blockOf(raw: unknown): Block | null {
  if (!isRecord(raw) || typeof raw.type !== 'string') return null;
  const make = BLOCKS[raw.type];
  return make === undefined ? null : make(raw);
}

export function entryOf(line: Record<string, unknown>): TranscriptEntry | null {
  if ((line.type !== 'user' && line.type !== 'assistant') || line.isSidechain === true) return null;
  const message = isRecord(line.message) ? line.message : {};
  const content = message.content;
  const blocks =
    typeof content === 'string'
      ? [blockOf({ type: 'text', text: content })]
      : Array.isArray(content)
        ? content.map(blockOf)
        : [];
  const kept = blocks.filter((b): b is Block => b !== null);
  if (kept.length === 0) return null;
  return { uuid: str(line.uuid) ?? '', at: str(line.timestamp), role: line.type, blocks: kept };
}

function promptText(content: unknown): string | null {
  if (typeof content === 'string') return content.trim() === '' ? null : content.trim();
  if (!Array.isArray(content)) return null;
  for (const block of content)
    if (isRecord(block) && block.type === 'text') {
      const text = str(block.text);
      if (text !== null) return text.trim();
    }
  return null;
}

export function firstPrompt(lines: Record<string, unknown>[]): string | null {
  for (const line of lines) {
    if (line.type !== 'user' || line.isSidechain === true) continue;
    const message = isRecord(line.message) ? line.message : {};
    const text = promptText(message.content);
    if (text !== null && !NOISE.some((n) => text.startsWith(n))) return text.slice(0, TITLE_CHARS);
  }
  return null;
}

export const promptTitle = (text: string): string | null => firstPrompt(parseLines(text));

export function noteToolBlock(found: Partial<ToolCall>, block: unknown, toolUse: string, at: string | null): void {
  if (!isRecord(block)) return;
  if (block.type === 'tool_use' && block.id === toolUse) {
    found.name = str(block.name) ?? 'tool';
    found.input = cap(JSON.stringify(block.input ?? {}, null, 1), INPUT_CAP);
    found.calledAt = at;
  }
  if (block.type === 'tool_result' && block.tool_use_id === toolUse) {
    found.result = cap(resultText(block.content), RESULT_CAP);
    found.isError = block.is_error === true;
    found.answeredAt = at;
  }
}

export function noteToolLine(found: Partial<ToolCall>, line: Record<string, unknown>, toolUse: string): void {
  const content = isRecord(line.message) ? line.message.content : null;
  if (!Array.isArray(content)) return;
  for (const block of content) noteToolBlock(found, block, toolUse, str(line.timestamp));
}

export function completedCall(name: string, found: Partial<ToolCall>): ToolCall {
  return { name, input: found.input ?? '{}', result: found.result ?? null, isError: found.isError ?? false, calledAt: found.calledAt ?? null, answeredAt: found.answeredAt ?? null };
}

export function timestampOf(line: Record<string, unknown>): number | null {
  const text = str(line.timestamp);
  const at = text === null ? Number.NaN : Date.parse(text);
  return Number.isFinite(at) ? at : null;
}
