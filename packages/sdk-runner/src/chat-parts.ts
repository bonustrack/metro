import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { CHAT_PARTS_MAX, chatName, clip, PART_TEXT_MAX, type ApprovalState, type ChatPart, type ToolPart, type TurnEvent } from '@metro-labs/core/chat';
import { QUESTION_TOOL, questionsOf, reasonOf, type ChatAnswers } from '@metro-labs/core/chat-question';
import { blocksOf, inputText, resultText } from '@metro-labs/core/chat-worker';
import { isRecord } from '@metro-labs/core/is-record';
import { ChatText, SAID, THOUGHT } from './chat-text.js';

export type Emit = (event: TurnEvent) => void;

export interface ToolHooks {
  placed(id: string, parts: ChatParts, n: number): void;
  result(id: string): string | null;
  held(id: string): boolean;
}

const NO_HOOKS: ToolHooks = { placed: () => undefined, result: () => null, held: () => false };

const NOTES_UNTIL = CHAT_PARTS_MAX - 100;

export class ChatParts {
  readonly parts: ChatPart[] = [];
  private readonly streamed = new Set<string>();
  private readonly tools = new Map<string, number>();
  private readonly text: ChatText;
  private readonly notes: ChatText;
  private said = 0;
  private shut = false;

  constructor(private readonly emit: Emit, private readonly hooks: ToolHooks = NO_HOOKS, readonly owner = '', answers = false) {
    this.text = new ChatText({ add: (text) => this.say(text), grow: (n, d) => { this.grow(n, d); } }, SAID, answers);
    this.notes = new ChatText({ add: (text) => (this.parts.length < NOTES_UNTIL ? this.open(text, { note: true }) : null), grow: (n, d) => { this.grow(n, d); } }, THOUGHT);
  }

  get spoken(): number {
    return this.said;
  }

  get empty(): boolean {
    return this.parts.length === 0;
  }

  get closed(): boolean {
    return this.shut;
  }

  tool(id: string): { n: number; part: ToolPart } | null {
    const n = this.tools.get(id);
    const part = n === undefined ? undefined : this.parts[n];
    return n === undefined || part?.type !== 'tool' ? null : { n, part };
  }

  put(n: number, part: ChatPart): void {
    this.parts[n] = part;
    if (!this.shut) this.emit({ t: 'part', n, part });
  }

  private add(part: ChatPart): number | null {
    if (this.parts.length >= CHAT_PARTS_MAX) return null;
    const n = this.parts.length;
    this.put(n, part);
    return n;
  }

  private say(text: string): number | null {
    this.said += 1;
    return this.open(text, {});
  }

  private open(text: string, flag: { note?: true }): number | null {
    const n = this.add({ type: 'text', text: '', ...flag });
    if (n !== null) this.grow(n, text);
    return n;
  }

  private grow(n: number, d: string): void {
    const part = this.parts[n];
    if (part?.type !== 'text') return;
    this.parts[n] = { ...part, text: clip(part.text + d, PART_TEXT_MAX) };
    this.emit({ t: 'delta', n, d });
  }

  private flush(): void {
    this.notes.flush();
    this.text.flush();
  }

  private addTool(id: string, name: string, input: string): void {
    if (name === QUESTION_TOOL) return;
    const n = this.add({ type: 'tool', id: chatName(id), name: chatName(name), input, result: null, ok: null });
    if (n === null) return;
    this.tools.set(id, n);
    this.hooks.placed(id, this, n);
  }

  private stream(event: Record<string, unknown>): void {
    const index = typeof event.index === 'number' ? event.index : -1;
    if (event.type === 'message_start' && isRecord(event.message) && typeof event.message.id === 'string') {
      this.streamed.add(event.message.id);
      this.notes.restart();
      this.text.restart();
    } else if (event.type === 'content_block_start' && isRecord(event.content_block)) this.started(event.content_block, index);
    else if (event.type === 'content_block_delta') this.delta(index, event.delta);
    else if (event.type === 'content_block_stop') this.stop(index);
  }

  private delta(index: number, delta: unknown): void {
    this.notes.delta(index, delta);
    this.text.delta(index, delta);
  }

  private stop(index: number): void {
    this.notes.stop(index);
    this.text.stop(index);
  }

  private started(block: Record<string, unknown>, index: number): void {
    if (block.type === 'text') this.text.start(index, typeof block.text === 'string' ? block.text : '');
    else if (block.type === 'thinking') this.notes.start(index, typeof block.thinking === 'string' ? block.thinking : '');
    else if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') this.addTool(block.id, block.name, '');
  }

  private toolUse(block: Record<string, unknown>): void {
    if (typeof block.id !== 'string' || typeof block.name !== 'string') return;
    const found = this.tool(block.id);
    if (found === null) this.addTool(block.id, block.name, inputText(block.input));
    else this.put(found.n, { ...found.part, input: inputText(block.input) });
  }

  private assistant(message: Record<string, unknown>): void {
    const live = typeof message.id === 'string' && this.streamed.has(message.id);
    if (live) this.flush();
    for (const block of blocksOf(message)) {
      if (block.type === 'tool_use') this.toolUse(block);
      else if (!live) this.whole(block);
    }
  }

  private whole(block: Record<string, unknown>): void {
    if (block.type === 'text' && typeof block.text === 'string') this.text.whole(block.text);
    else if (block.type === 'thinking' && typeof block.thinking === 'string') this.notes.whole(block.thinking);
  }

  private toolResult(block: Record<string, unknown>): void {
    const id = typeof block.tool_use_id === 'string' ? block.tool_use_id : '';
    const found = this.hooks.held(id) ? null : this.tool(id);
    if (found !== null) this.put(found.n, { ...found.part, result: this.hooks.result(id) ?? resultText(block.content), ok: block.is_error !== true });
  }

  take(message: SDKMessage): void {
    if ('parent_tool_use_id' in message && typeof message.parent_tool_use_id === 'string') return;
    if (message.type === 'stream_event' && isRecord(message.event)) this.stream(message.event);
    else if (message.type === 'assistant' && isRecord(message.message)) this.assistant(message.message);
    else if (message.type === 'user') for (const block of blocksOf(message.message)) if (block.type === 'tool_result') this.toolResult(block);
  }

  close(): void {
    this.flush();
    this.shut = true;
  }

  textStart(index: number): void {
    this.text.start(index, '');
  }

  textDelta(index: number, text: string): void {
    this.text.delta(index, { type: 'text_delta', text });
  }

  textStop(index: number): void {
    this.text.stop(index);
  }

  textWhole(text: string): void {
    this.text.whole(text);
  }

  toolStarted(id: string, name: string, input: string): void {
    if (this.tool(id) === null) this.addTool(id, name, input);
  }

  note(text: string): void {
    this.add({ type: 'text', text: clip(text, PART_TEXT_MAX), notice: true });
  }

  reserve(): number | null {
    if (this.parts.length >= CHAT_PARTS_MAX) return null;
    this.parts.push({ type: 'text', text: '' });
    this.said += 1;
    return this.parts.length - 1;
  }

  ask(id: string, tool: string, input: Record<string, unknown>, reason?: string): number | null {
    const questions = tool === QUESTION_TOOL ? questionsOf(input.questions) : null;
    return this.add({ type: 'approval', id, tool: chatName(tool), input: inputText(input), ...reasonOf(tool, reason), state: 'waiting', ...(questions === null ? {} : { questions }) });
  }

  answered(n: number, state: ApprovalState, answers: ChatAnswers | null = null): void {
    const part = this.parts[n];
    if (part?.type === 'approval') this.put(n, { ...part, state, ...(answers === null ? {} : { answers }) });
  }
}
