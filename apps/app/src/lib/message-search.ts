import type { ChatHistory } from '@metro-labs/client/api/chat-history';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import { shownText } from './chat-link-text.js';
import { replyText } from './chat-words.js';
import { tokensOf } from './jump.js';

const LEAD = 32;
const LENGTH = 150;

export interface MessageMatch {
  message: ChatMessage;
  snippet: string;
}

export function withHistory(earlier: ChatHistory | null, current: ChatHistory): ChatHistory {
  if (earlier === null) return current;
  const first = current.messages[0]?.seq ?? Infinity;
  const before = earlier.messages.filter((m) => m.seq < first);
  if (before.length === 0) return current;
  const known = new Set(current.people.map((p) => p.id));
  return { messages: [...before, ...current.messages], people: [...current.people, ...earlier.people.filter((p) => !known.has(p.id))] };
}

const wordsOf = (m: ChatMessage): string => shownText(m.text ?? replyText(m.reply?.parts ?? [])).replace(/\s+/g, ' ').trim();

function snippetOf(text: string, tokens: string[]): string | null {
  const lower = text.toLowerCase();
  let start = text.length;
  for (const token of tokens) {
    const at = lower.indexOf(token);
    if (at < 0) return null;
    start = Math.min(start, at);
  }
  const from = Math.max(0, start - LEAD);
  return `${from > 0 ? '…' : ''}${text.slice(from, from + LENGTH)}${from + LENGTH < text.length ? '…' : ''}`;
}

export function messageMatches(messages: readonly ChatMessage[], query: string, limit: number): MessageMatch[] {
  const tokens = tokensOf(query);
  if (tokens.length === 0) return [];
  const matches: MessageMatch[] = [];
  for (let i = messages.length - 1; i >= 0 && matches.length < limit; i -= 1) {
    const message = messages[i];
    if (message === undefined || message.role === 'event') continue;
    const snippet = snippetOf(wordsOf(message), tokens);
    if (snippet !== null) matches.push({ message, snippet });
  }
  return matches;
}
