import { tool } from '@anthropic-ai/claude-agent-sdk';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { CHAT_TITLE_MAX } from '@metro-labs/core/chat';

const DESCRIPTION = `Rename this metro.box chat. Everyone in the chat sees the new title, and a line in the chat says you renamed it. Give a short title that says what the chat is about, ${String(CHAT_TITLE_MAX)} characters at most.`;

const said = (text: string, isError = false): CallToolResult => ({ content: [{ type: 'text', text }], ...(isError ? { isError } : {}) });

export function renameAnswer(raw: string, rename: (title: string) => void): CallToolResult {
  const title = raw.replace(/\s+/g, ' ').trim();
  if (title === '' || title.length > CHAT_TITLE_MAX) return said(`A chat title is 1 to ${String(CHAT_TITLE_MAX)} characters.`, true);
  rename(title);
  return said(`Renamed this chat to "${title}".`);
}

export const renameChatTool = (rename: (title: string) => void) =>
  tool('rename_chat', DESCRIPTION, { title: z.string().describe('The new title of this chat.') }, (args) => Promise.resolve(renameAnswer(args.title, rename)), {
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  });
