import type { Query } from '@anthropic-ai/claude-agent-sdk';
import { CHAT_EFFORT_HEADER, CHAT_MODEL_HEADER, chatModelText } from '@metro-labs/core/chat';
import type { ChatRequest } from './chat-request.js';

export type ChatChoice = Pick<ChatRequest, 'effort' | 'model'>;

const CHOICE_HEADERS = [CHAT_EFFORT_HEADER, CHAT_MODEL_HEADER];

const ours = (line: string): boolean => CHOICE_HEADERS.includes(line.slice(0, line.indexOf(':')).trim().toLowerCase());

export function chatHeaders(base: string | undefined, choice: ChatChoice): string {
  const kept = (base ?? '').split('\n').filter((line) => line.trim() !== '' && !ours(line));
  const effort = choice.effort === null ? [] : [`${CHAT_EFFORT_HEADER}: ${choice.effort}`];
  const model = choice.model === null ? [] : [`${CHAT_MODEL_HEADER}: ${chatModelText(choice.model)}`];
  return [...kept, ...effort, ...model].join('\n');
}

export class ChatHeaders {
  private current: string;

  constructor(private readonly base: string | undefined, first: ChatChoice) {
    this.current = chatHeaders(base, first);
  }

  env(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    return this.current === (env.ANTHROPIC_CUSTOM_HEADERS ?? '') ? env : { ...env, ANTHROPIC_CUSTOM_HEADERS: this.current };
  }

  differs(choice: ChatChoice): boolean {
    return chatHeaders(this.base, choice) !== this.current;
  }

  async follow(session: Pick<Query, 'applyFlagSettings'>, choice: ChatChoice): Promise<void> {
    const next = chatHeaders(this.base, choice);
    if (next === this.current) return;
    await session.applyFlagSettings({ env: { ANTHROPIC_CUSTOM_HEADERS: next } });
    this.current = next;
  }
}
