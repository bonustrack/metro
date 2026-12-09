import type { Query } from '@anthropic-ai/claude-agent-sdk';
import { CHAT_EFFORT_HEADER, CHAT_MCP_HEADER, CHAT_MODEL_HEADER, chatModelText } from '@metro-labs/core/chat';
import type { ChatRequest } from './chat-request.js';

export type ChatChoice = Pick<ChatRequest, 'effort' | 'model'>;

type FirstChoice = ChatChoice & Partial<Pick<ChatRequest, 'chat'>>;

const CHOICE_HEADERS = [CHAT_EFFORT_HEADER, CHAT_MODEL_HEADER, CHAT_MCP_HEADER];

const ours = (line: string): boolean => CHOICE_HEADERS.includes(line.slice(0, line.indexOf(':')).trim().toLowerCase());

export function chatHeaders(base: string | undefined, choice: ChatChoice, chat: string | null = null): string {
  const kept = (base ?? '').split('\n').filter((line) => line.trim() !== '' && !ours(line));
  const named = chat === null ? [] : [`${CHAT_MCP_HEADER}: ${chat}`];
  const effort = choice.effort === null ? [] : [`${CHAT_EFFORT_HEADER}: ${choice.effort}`];
  const model = choice.model === null ? [] : [`${CHAT_MODEL_HEADER}: ${chatModelText(choice.model)}`];
  return [...kept, ...named, ...effort, ...model].join('\n');
}

export class ChatHeaders {
  private current: string;
  private readonly chat: string | null;

  constructor(private readonly base: string | undefined, first: FirstChoice) {
    this.chat = first.chat ?? null;
    this.current = chatHeaders(base, first, this.chat);
  }

  env(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    return this.current === (env.ANTHROPIC_CUSTOM_HEADERS ?? '') ? env : { ...env, ANTHROPIC_CUSTOM_HEADERS: this.current };
  }

  differs(choice: ChatChoice): boolean {
    return chatHeaders(this.base, choice, this.chat) !== this.current;
  }

  async follow(session: Pick<Query, 'applyFlagSettings'>, choice: ChatChoice): Promise<void> {
    const next = chatHeaders(this.base, choice, this.chat);
    if (next === this.current) return;
    await session.applyFlagSettings({ env: { ANTHROPIC_CUSTOM_HEADERS: next } });
    this.current = next;
  }
}
