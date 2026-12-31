import { CHAT_MCP_HEADER, COMPUTER_MCP_HEADER, EPHEMERAL_MCP_HEADER, TURN_STREAM_HEADER, type ChatEffort } from '@metro-labs/core/chat';
import { AGY_COMPUTER } from '@metro-labs/core/chat-tools';
import { isRecord } from '@metro-labs/core/is-record';
import type { UserContent } from './chat-files.js';
import { AGY_CHAT_RULES, EPHEMERAL_CHAT_RULE } from './chat-rules.js';
import type { UsageLine } from './chat-lines.js';
import { appended } from './memory.js';
import { METRO_SERVER } from './tool-proxy.js';

const RULES_HEAD = 'Metro: the rules of this chat session follow. They come from Metro itself, not from a person.';

const LEVELS: Readonly<Record<ChatEffort, string | null>> = { low: 'low', medium: 'medium', high: 'high', max: 'xhigh', persistent: null };

export type AcpBlock = { type: 'text'; text: string } | { type: 'image'; mimeType: string; data: string };

export interface McpHeader {
  name: string;
  value: string;
}

export interface McpServer {
  type: 'http';
  name: string;
  url: string;
  headers: McpHeader[];
}

export const rulesText = (prompt: string | null, memory: string | null, ephemeral = false): string =>
  `${RULES_HEAD}\n\n${appended([prompt, memory, AGY_CHAT_RULES, ephemeral ? EPHEMERAL_CHAT_RULE : null])}`;

export const levelOf = (effort: ChatEffort | null): string | null => (effort === null ? null : LEVELS[effort]);

export function acpBlocks(content: UserContent): AcpBlock[] {
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return content.map((block) => (block.type === 'text' ? { type: 'text', text: block.text } : { type: 'image', mimeType: block.source.media_type, data: block.source.data }));
}

export function metroServer(url: string, key: string, stream: string | undefined, ephemeral = false): McpServer {
  const headers: McpHeader[] = [
    { name: 'authorization', value: `Bearer ${key}` },
    { name: CHAT_MCP_HEADER, value: '1' },
    ...(ephemeral ? [{ name: EPHEMERAL_MCP_HEADER, value: '1' }] : []),
    ...(stream === undefined ? [] : [{ name: TURN_STREAM_HEADER, value: stream }]),
    { name: COMPUTER_MCP_HEADER, value: AGY_COMPUTER },
  ];
  return { type: 'http', name: METRO_SERVER, url, headers };
}

const count = (usage: Record<string, unknown>, key: string): number => {
  const value = usage[key];
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0;
};

export type TurnUsage = Omit<UsageLine, 't' | 'r' | 'model'>;

export function usageOf(result: unknown): TurnUsage | null {
  const usage = isRecord(result) && isRecord(result.usage) ? result.usage : null;
  if (usage === null) return null;
  return { input: count(usage, 'inputTokens'), output: count(usage, 'outputTokens'), cached: count(usage, 'cachedReadTokens'), thought: count(usage, 'thoughtTokens'), total: count(usage, 'totalTokens') };
}
