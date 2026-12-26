import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { CHAT_FILE_MAX } from '@metro-labs/core/chat';
import { PARTS_FULL, SHARE_FILE_DESCRIPTION, SHARE_FILE_TOOL, SHARE_NAME_TEXT, SHARE_PATH_TEXT, SHARE_REFUSED, sharedFileOf, sharedText, type SharedFile } from '@metro-labs/core/chat-tools';
import { chatTagsTool, resultOf, type AskTags } from './chat-tags-tool.js';
import { memoryRoutineTool } from './memory-routine-tool.js';
import { renameChatTool } from './rename-chat.js';

export const CHAT_SERVER = 'chat';
export const SHARE_TOOL = `mcp__${CHAT_SERVER}__share_file`;
export const RENAME_TOOL = `mcp__${CHAT_SERVER}__rename_chat`;
export const TAGS_TOOL = `mcp__${CHAT_SERVER}__chat_tags`;
export const MEMORY_ROUTINE_TOOL = `mcp__${CHAT_SERVER}__memory_routine`;

export type { SharedFile } from '@metro-labs/core/chat-tools';

const within = (home: string, path: string): boolean => path === home || path.startsWith(`${home}${sep}`);

function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

const MISSING = new Set(['ENOENT', 'ENOTDIR', 'ELOOP']);

function realOf(path: string): string | { refused: string } {
  try {
    return realpathSync(path);
  } catch (err) {
    const missing = MISSING.has(String((err as { code?: unknown }).code));
    return { refused: missing ? SHARE_REFUSED.missing : SHARE_REFUSED.unreadable };
  }
}

function readable(path: string): boolean {
  try {
    accessSync(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

export function checkShare(given: string, home: string, cwd: string): { path: string } | { refused: string } {
  const path = resolve(cwd, given);
  const real = realOf(path);
  if (typeof real !== 'string') return real;
  if (real !== path && !within(realOrSelf(home), real)) return { refused: SHARE_REFUSED.link };
  const stat = statSync(real);
  if (stat.isDirectory()) return { refused: SHARE_REFUSED.folder };
  if (!stat.isFile()) return { refused: SHARE_REFUSED.special };
  if (stat.size > CHAT_FILE_MAX) return { refused: SHARE_REFUSED.large };
  return readable(real) ? { path } : { refused: SHARE_REFUSED.unreadable };
}

const said = (text: string, isError = false): CallToolResult => resultOf({ text, isError });

const unchecked = (given: string, home: string): { path: string } => ({ path: resolve(home, given) });

export function shareAnswer(args: { path: string; name?: string }, share: (file: SharedFile) => boolean, home: string, cwd: string, local = true): CallToolResult {
  const checked = local ? checkShare(args.path, home, cwd) : unchecked(args.path, home);
  if ('refused' in checked) return said(checked.refused, true);
  const file = sharedFileOf(checked.path, args.name);
  if (!share(file)) return said(PARTS_FULL, true);
  return said(sharedText(file.name));
}

export function chatServer(share: (file: SharedFile) => boolean, home: string, rename: (title: string) => void = () => undefined, cwd: () => string = () => process.cwd(), tags: AskTags | null = null, local = true, ephemeral = false): McpSdkServerConfigWithInstance {
  const shareFile = tool(
    SHARE_FILE_TOOL,
    SHARE_FILE_DESCRIPTION,
    {
      path: z.string().describe(SHARE_PATH_TEXT),
      name: z.string().optional().describe(SHARE_NAME_TEXT),
    },
    (args) =>
      Promise.resolve()
        .then(() => shareAnswer(args, share, home, cwd(), local))
        .catch(() => said(SHARE_REFUSED.failed, true)),
    { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
  );
  const tools = ephemeral ? [shareFile] : [shareFile, renameChatTool(rename), memoryRoutineTool(home), ...(tags === null ? [] : [chatTagsTool(tags)])];
  return createSdkMcpServer({ name: CHAT_SERVER, version: '0.1.0', alwaysLoad: true, tools });
}
