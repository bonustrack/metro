import { tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { RENAME_CHAT_DESCRIPTION, RENAME_CHAT_TOOL, RENAME_TITLE_TEXT, renameAnswer } from '@metro-labs/core/chat-tools';
import { resultOf } from './chat-tags-tool.js';

export const renameChatTool = (rename: (title: string) => void) =>
  tool(RENAME_CHAT_TOOL, RENAME_CHAT_DESCRIPTION, { title: z.string().describe(RENAME_TITLE_TEXT) }, (args) => Promise.resolve(resultOf(renameAnswer(args.title, rename))), {
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  });
