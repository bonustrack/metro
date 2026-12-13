import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { CHAT_ERROR_MAX, clip, type ReplyState, type ToolPart, type TurnEvent } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { ChatParts, type ToolHooks } from './chat-parts.js';
import { uuidsOf } from './session-watch.js';

const FAILED = 'The agent could not finish this reply.';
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

const USAGE_KEYS = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'] as const;

export function tokensIn(result: Extract<SDKMessage, { type: 'result' }>): number {
  const usage: unknown = result.usage;
  if (!isRecord(usage)) return 0;
  return USAGE_KEYS.reduce((sum, key) => {
    const count = usage[key];
    return typeof count === 'number' && Number.isInteger(count) && count > 0 ? sum + count : sum;
  }, 0);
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
  stopping = false;
  ended = false;
  tokens = 0;
  asks = 0;
  private announced = false;
  private asked: string[];

  constructor(readonly id: string, readonly kind: ReplyKind, private readonly out: (line: Tagged | { t: 'post'; r: string }) => void, hooks: ToolHooks, owners: readonly string[] = []) {
    this.asked = kind === 'turn' && id !== '' ? [id] : [...owners];
    this.parts = new ChatParts((event) => {
      this.touch();
      out({ ...event, r: id });
    }, hooks, id);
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

  get shown(): boolean {
    return this.announced;
  }

  touch(): void {
    if (this.announced) return;
    this.announced = true;
    if (this.kind === 'post') this.out({ t: 'post', r: this.id });
  }

  finish(outcome: Outcome): void {
    if (this.ended) return;
    this.ended = true;
    this.parts.close();
    if (this.kind === 'turn' || this.announced) this.out({ t: 'done', ...outcome, ...(this.tokens > 0 ? { tokens: this.tokens } : {}), r: this.id });
  }
}
