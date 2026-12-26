import { isAbsolute, resolve } from 'node:path';
import type { ChatTagsChange } from '@metro-labs/core/chat-tags';
import { questionsOf, type ChatAnswers, type ChatQuestion } from '@metro-labs/core/chat-question';
import {
  CHAT_TAGS_DESCRIPTION,
  CHAT_TAGS_TOOL,
  EMPTY_REMOVES,
  RENAME_CHAT_DESCRIPTION,
  RENAME_CHAT_TOOL,
  RENAME_TITLE_TEXT,
  SHARE_ABSOLUTE_TEXT,
  SHARE_FILE_DESCRIPTION,
  SHARE_FILE_TOOL,
  SHARE_NAME_TEXT,
  SHARE_REFUSED,
  TAGS_LABELS_TEXT,
  TAGS_PRIORITY_TEXT,
  TAGS_STATUS_TEXT,
  renameAnswer,
  sharedFileOf,
  sharedText,
  tagsAnswer,
  type ToolAnswer,
} from '@metro-labs/core/chat-tools';
import { errMsg, log } from '@metro-labs/core/log';
import type { ToolResult } from '@metro-labs/core/stations/types';
import { ApiError } from '@metro-labs/http/api-error';
import { errResult, ok } from './ctx.js';
import type { ToolDef } from './tool-def.js';

export type FileCheck = 'ok' | 'missing' | 'link' | 'folder' | 'special' | 'unreadable' | 'large';

export interface ChatToolsHost {
  poll: (stream: string, questions: ChatQuestion[]) => Promise<ChatAnswers | null>;
  chatOf: (stream: string) => string | null;
  rename: (chat: string, title: string) => Promise<void>;
  tags: (chat: string, change: ChatTagsChange) => Promise<Record<string, unknown>>;
  check: (path: string) => Promise<FileCheck>;
}

const text = (description: string): Record<string, unknown> => ({ type: 'string', description });

const CHAT_POLL_TOOL = 'chat_poll';

export const CHAT_TOOL_DEFS: ToolDef[] = [
  {
    name: CHAT_POLL_TOOL,
    description: 'Show an interactive poll in this Metro chat and wait for the answer. Ask 1 to 4 distinct questions with 2 to 4 distinct choices each. Main thread only, never for guests.',
    group: 'write',
    inputSchema: {
      type: 'object', required: ['questions'], properties: {
        questions: { type: 'array', minItems: 1, maxItems: 4, items: {
          type: 'object', required: ['question', 'options'], properties: {
            question: text('Question to ask'), header: text('Short heading'), multiSelect: { type: 'boolean' },
            options: { type: 'array', minItems: 2, maxItems: 4, items: {
              type: 'object', required: ['label'], properties: { label: text('Choice'), description: text('Optional explanation') },
            } },
          },
        } },
      },
    },
  },
  {
    name: SHARE_FILE_TOOL,
    description: SHARE_FILE_DESCRIPTION,
    group: 'write',
    inputSchema: { type: 'object', properties: { path: text(SHARE_ABSOLUTE_TEXT), name: text(SHARE_NAME_TEXT) }, required: ['path'] },
  },
  {
    name: RENAME_CHAT_TOOL,
    description: RENAME_CHAT_DESCRIPTION,
    group: 'write',
    inputSchema: { type: 'object', properties: { title: text(RENAME_TITLE_TEXT) }, required: ['title'] },
  },
  {
    name: CHAT_TAGS_TOOL,
    description: CHAT_TAGS_DESCRIPTION,
    group: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        status: text(`${TAGS_STATUS_TEXT} ${EMPTY_REMOVES}`),
        priority: text(`${TAGS_PRIORITY_TEXT} ${EMPTY_REMOVES}`),
        labels: { type: 'array', items: { type: 'string' }, description: TAGS_LABELS_TEXT },
      },
    },
  },
];

export const PRIVATE_CHAT_TOOLS: ReadonlySet<string> = new Set([SHARE_FILE_TOOL, CHAT_POLL_TOOL]);
export const CHAT_TOOLS: ReadonlySet<string> = new Set(CHAT_TOOL_DEFS.map((def) => def.name));

const NO_CHAT = 'This chat is not open on this server any more, so nothing changed.';
const NOT_TAKEN = 'metro.box did not take the change. Try again later.';
const PATH_MAX = 4096;

let host: ChatToolsHost | null = null;

export function setChatToolsHost(next: ChatToolsHost | null): void {
  host = next;
}

const refused = (said: string): ToolAnswer => ({ text: said, isError: true });

async function share(args: Record<string, unknown>, check: ChatToolsHost['check']): Promise<ToolAnswer> {
  const given = typeof args.path === 'string' ? args.path : '';
  if (!isAbsolute(given)) return refused(SHARE_REFUSED.relative);
  if (given.length > PATH_MAX || /[\0\n]/.test(given)) return refused(SHARE_REFUSED.missing);
  const path = resolve(given);
  const checked = await check(path);
  if (checked !== 'ok') return refused(SHARE_REFUSED[checked]);
  return { text: sharedText(sharedFileOf(path, args.name).name), isError: false };
}

async function rename(args: Record<string, unknown>, chat: string, using: ChatToolsHost): Promise<ToolAnswer> {
  let title: string | null = null;
  const said = renameAnswer(typeof args.title === 'string' ? args.title : '', (clean) => {
    title = clean;
  });
  if (title !== null) await using.rename(chat, title);
  return said;
}

const blankRemoves = (args: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(args).map(([key, value]) => [key, (key === 'status' || key === 'priority') && value === '' ? null : value]));

function answerOf(name: string, args: Record<string, unknown>, chat: string, using: ChatToolsHost): Promise<ToolAnswer> {
  if (name === SHARE_FILE_TOOL) return share(args, using.check);
  if (name === RENAME_CHAT_TOOL) return rename(args, chat, using);
  return tagsAnswer(blankRemoves(args), (change) => using.tags(chat, change));
}

async function poll(args: Record<string, unknown>, stream: string, using: ChatToolsHost): Promise<ToolResult> {
  const questions = questionsOf(args.questions);
  if (!questions) return errResult('Provide 1 to 4 different questions with 2 to 4 different labeled options each.');
  const answers = await using.poll(stream, questions);
  return answers ? ok(JSON.stringify({ answers })) : errResult('No answer received. Continue without it or ask in plain text.');
}

export async function runChatTool(name: string, args: Record<string, unknown>, stream: string | undefined): Promise<ToolResult> {
  const using = host;
  if (using === null || stream === undefined) return errResult(NO_CHAT);
  const chat = using.chatOf(stream);
  if (chat === null) return errResult(NO_CHAT);
  try {
    if (name === CHAT_POLL_TOOL) return await poll(args, stream, using);
    const said = await answerOf(name, args, chat, using);
    return said.isError ? errResult(said.text) : ok(said.text);
  } catch (err) {
    log.warn({ tool: name, err: errMsg(err) }, 'chat: a chat tool of a Codex or agy chat failed');
    if (err instanceof ApiError) return errResult(err.message);
    return errResult(name === SHARE_FILE_TOOL ? SHARE_REFUSED.failed : NOT_TAKEN);
  }
}
