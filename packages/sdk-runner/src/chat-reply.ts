import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { CHAT_ERROR_MAX, clip, type ReplyState, type ToolPart, type TurnEvent } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { ChatParts, type ToolHooks } from './chat-parts.js';
import { contextOf, streamedUsage, uuidsOf } from './session-watch.js';

const FAILED = 'The agent could not finish this reply.';
export const NUDGE = "Metro: your last turn ended without an answer to the person's chat message above. Answer them now, here.";
export const NO_ANSWER = 'The agent did not answer this message. Send it again.';

export type ReplyKind = 'turn' | 'post';

export type Tagged = TurnEvent & { r: string };

export interface Revision {
  t: 'revise';
  r: string;
  n: number;
  part: ToolPart;
}

export interface Outcome {
  state: ReplyState;
  error: string | null;
}

export const DONE: Outcome = { state: 'done', error: null };
export const STOPPED: Outcome = { state: 'stopped', error: null };

const OUTPUT: ReadonlySet<string> = new Set(['assistant', 'stream_event', 'user']);

export const ownOutput = (message: SDKMessage): boolean => OUTPUT.has(message.type) && 'parent_tool_use_id' in message && message.parent_tool_use_id === null;

export class CallMeter {
  private usage: Record<string, unknown> = {};
  private last = 0;

  observe(message: SDKMessage): void {
    if (message.type === 'assistant') this.last = contextOf(message.message.usage) || this.last;
    else if (message.type === 'stream_event') this.stream({ ...message.event });
  }

  take(): number {
    const size = this.last;
    this.last = 0;
    this.usage = {};
    return size;
  }

  private stream(event: Record<string, unknown>): void {
    const usage = streamedUsage(this.usage, event);
    if (usage === null) return;
    this.usage = usage;
    this.last = contextOf(usage) || this.last;
  }
}

export function writtenIn(result: Extract<SDKMessage, { type: 'result' }>): number {
  const usage: unknown = result.usage;
  const count = isRecord(usage) ? usage.output_tokens : 0;
  return typeof count === 'number' && Number.isInteger(count) && count > 0 ? count : 0;
}

type Result = Extract<SDKMessage, { type: 'result' }>;

export function outcomeOf(result: Result): Outcome {
  if (result.subtype === 'success' && !result.is_error) return { state: 'done', error: null };
  const said = result.subtype === 'success' ? result.result : result.errors.join('; ');
  return { state: 'error', error: clip(said === '' ? FAILED : said, CHAT_ERROR_MAX) };
}

export const covers = (message: SDKMessage, uuid: string | null): boolean => uuid !== null && (uuidsOf({ ...message })?.includes(uuid) ?? false);

export class Reply {
  readonly parts: ChatParts;
  uuid: string | null = null;
  nudged = false;
  checks = 0;
  worked = false;
  stopping = false;
  ended = false;
  asks = 0;
  private lastCall = 0;
  private written = 0;
  private announced = false;
  private asked: string[];
  private readonly waiting: TurnEvent[] = [];

  constructor(readonly id: string, readonly kind: ReplyKind, private readonly out: (line: Tagged | { t: 'post'; r: string }) => void, hooks: ToolHooks, owners: readonly string[] = [], readonly quiet = false) {
    this.asked = kind === 'turn' && id !== '' ? [id] : [...owners];
    this.parts = new ChatParts((event) => { this.send(event); }, hooks, id, !quiet);
  }

  get tokens(): number {
    return this.lastCall + this.written;
  }

  spend(lastCall: number, written: number): void {
    if (lastCall > 0) this.lastCall = lastCall;
    this.written += written;
  }

  get owners(): readonly string[] {
    return this.asked;
  }

  addOwners(more: readonly string[]): void {
    if (this.kind === 'post') this.asked = [...new Set([...this.asked, ...more])];
  }

  get spoke(): boolean {
    return this.parts.spoken > 0;
  }

  get settled(): boolean {
    return this.spoke || this.quiet;
  }

  get shown(): boolean {
    return this.announced;
  }

  touch(): void {
    if (this.announced) return;
    this.announced = true;
    if (this.kind === 'post') this.out({ t: 'post', r: this.id });
    for (const event of this.waiting.splice(0)) this.out({ ...event, r: this.id });
  }

  private send(event: TurnEvent): void {
    if (this.kind === 'post' && !this.announced && this.noted(event)) {
      this.waiting.push(event);
      return;
    }
    this.touch();
    this.out({ ...event, r: this.id });
  }

  private noted(event: TurnEvent): boolean {
    const part = event.t === 'done' ? undefined : this.parts.parts[event.n];
    return part?.type === 'text' && part.note === true;
  }

  finish(outcome: Outcome): void {
    if (this.ended) return;
    this.ended = true;
    this.parts.close();
    if (this.kind === 'turn' || this.announced) this.out({ t: 'done', ...outcome, ...(this.tokens > 0 ? { tokens: this.tokens } : {}), r: this.id });
  }
}
