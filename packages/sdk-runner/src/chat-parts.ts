import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { CHAT_PARTS_MAX, chatName, clip, PART_TEXT_MAX, STEP_TEXT_MAX, TOOL_TEXT_MAX, WORKER_ID_RE, type ApprovalState, type ChatPart, type TurnEvent } from '@metro-labs/core/chat';
import { blocksOf, HANDBACK, inputText, resultText } from '@metro-labs/core/chat-worker';
import { isRecord } from '@metro-labs/core/is-record';

export type Emit = (event: TurnEvent) => void;

const stepInput = (input: unknown): string => {
  if (!isRecord(input)) return '';
  const first = ['description', 'command', 'file_path', 'path', 'pattern', 'query', 'url', 'prompt'].map((key) => input[key]).find((value) => typeof value === 'string');
  return typeof first === 'string' ? first.replace(/\s+/g, ' ').trim() : '';
};

const HARNESS_STEPS: ReadonlySet<string> = new Set([HANDBACK]);

function reportIn(message: unknown): string | null {
  const reports = blocksOf(message).map((block) => (block.type === 'tool_use' && block.name === HANDBACK && isRecord(block.input) ? block.input.message : null));
  const report = reports.find((text) => typeof text === 'string' && text.trim() !== '');
  return typeof report === 'string' ? clip(report, TOOL_TEXT_MAX) : null;
}

function stepsIn(message: unknown): { count: number; last: string | null } {
  const calls = blocksOf(message).filter((block) => block.type === 'tool_use' && typeof block.name === 'string' && !HARNESS_STEPS.has(block.name));
  const last = calls.at(-1);
  return { count: calls.length, last: last === undefined ? null : clip(`${String(last.name)} ${stepInput(last.input)}`.trim(), STEP_TEXT_MAX) };
}

const deltaText = (delta: unknown): string | null =>
  isRecord(delta) && delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text !== '' ? delta.text : null;


export class ChatParts {
  readonly parts: ChatPart[] = [];
  private readonly streamed = new Set<string>();
  private readonly blocks = new Map<number, number | null>();
  private readonly tools = new Map<string, number>();
  private readonly reports = new Map<string, string>();

  constructor(private readonly emit: Emit) {}

  private put(n: number, part: ChatPart): void {
    this.parts[n] = part;
    this.emit({ t: 'part', n, part });
  }

  private add(part: ChatPart): number | null {
    if (this.parts.length >= CHAT_PARTS_MAX) return null;
    const n = this.parts.length;
    this.put(n, part);
    return n;
  }

  private addTool(id: string, name: string, input: string): void {
    const n = this.add({ type: 'tool', id: chatName(id), name: chatName(name), input, result: null, ok: null });
    if (n !== null) this.tools.set(id, n);
  }

  private started(block: Record<string, unknown>, index: number): void {
    if (block.type === 'text') this.blocks.set(index, this.add({ type: 'text', text: typeof block.text === 'string' ? clip(block.text, PART_TEXT_MAX) : '' }));
    else if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') this.addTool(block.id, block.name, '');
    else this.blocks.set(index, null);
  }

  private delta(index: number, delta: unknown): void {
    const text = deltaText(delta);
    const n = this.blocks.get(index) ?? null;
    const part = n === null ? undefined : this.parts[n];
    if (text === null || n === null || part?.type !== 'text') return;
    this.parts[n] = { type: 'text', text: clip(part.text + text, PART_TEXT_MAX) };
    this.emit({ t: 'delta', n, d: text });
  }

  private stream(event: Record<string, unknown>): void {
    const index = typeof event.index === 'number' ? event.index : -1;
    if (event.type === 'message_start' && isRecord(event.message) && typeof event.message.id === 'string') {
      this.streamed.add(event.message.id);
      this.blocks.clear();
    } else if (event.type === 'content_block_start' && isRecord(event.content_block)) this.started(event.content_block, index);
    else if (event.type === 'content_block_delta') this.delta(index, event.delta);
  }

  private toolUse(block: Record<string, unknown>): void {
    if (typeof block.id !== 'string' || typeof block.name !== 'string') return;
    const n = this.tools.get(block.id);
    const part = n === undefined ? undefined : this.parts[n];
    if (n === undefined || part?.type !== 'tool') this.addTool(block.id, block.name, inputText(block.input));
    else this.put(n, { ...part, input: inputText(block.input) });
  }

  private assistant(message: Record<string, unknown>): void {
    const live = typeof message.id === 'string' && this.streamed.has(message.id);
    for (const block of blocksOf(message)) {
      if (block.type === 'tool_use') this.toolUse(block);
      else if (!live && block.type === 'text' && typeof block.text === 'string' && block.text !== '') this.add({ type: 'text', text: clip(block.text, PART_TEXT_MAX) });
    }
  }

  private toolResult(block: Record<string, unknown>): void {
    const id = typeof block.tool_use_id === 'string' ? block.tool_use_id : '';
    const n = this.tools.get(id);
    const part = n === undefined ? undefined : this.parts[n];
    if (n === undefined || part?.type !== 'tool') return;
    this.put(n, { ...part, result: this.reports.get(id) ?? resultText(block.content), ok: block.is_error !== true });
  }

  private subagent(parent: string, message: SDKMessage): void {
    const n = this.tools.get(parent);
    const part = n === undefined ? undefined : this.parts[n];
    if (n === undefined || part?.type !== 'tool' || message.type !== 'assistant') return;
    const report = reportIn(message.message);
    if (report !== null) this.reports.set(parent, report);
    const { count, last } = stepsIn(message.message);
    if (count > 0) this.put(n, { ...part, steps: (part.steps ?? 0) + count, ...(last === null ? {} : { now: last }) });
  }

  private own(message: SDKMessage): void {
    if (message.type === 'stream_event' && isRecord(message.event)) this.stream(message.event);
    else if (message.type === 'assistant' && isRecord(message.message)) this.assistant(message.message);
    else if (message.type === 'user') for (const block of blocksOf(message.message)) if (block.type === 'tool_result') this.toolResult(block);
  }

  private workerStarted(tool: string, worker: string): void {
    const n = this.tools.get(tool);
    const part = n === undefined ? undefined : this.parts[n];
    if (n !== undefined && part?.type === 'tool' && WORKER_ID_RE.test(worker)) this.put(n, { ...part, worker });
  }

  take(message: SDKMessage): void {
    if (message.type === 'system' && message.subtype === 'task_started') {
      if (message.tool_use_id !== undefined) this.workerStarted(message.tool_use_id, message.task_id);
      return;
    }
    const parent = 'parent_tool_use_id' in message ? message.parent_tool_use_id : undefined;
    if (typeof parent === 'string') this.subagent(parent, message);
    else if (parent === null) this.own(message);
  }

  reserve(): number | null {
    if (this.parts.length >= CHAT_PARTS_MAX) return null;
    this.parts.push({ type: 'text', text: '' });
    return this.parts.length - 1;
  }

  ask(id: string, tool: string, input: Record<string, unknown>): number | null {
    return this.add({ type: 'approval', id, tool: chatName(tool), input: inputText(input), state: 'waiting' });
  }

  answered(n: number, state: ApprovalState): void {
    const part = this.parts[n];
    if (part?.type === 'approval') this.put(n, { ...part, state });
  }
}
