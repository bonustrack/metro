import { basename, extname, isAbsolute, resolve } from 'node:path';
import { CHAT_TITLE_MAX, fileNameOf } from './chat.js';
import { CHAT_LABELS_MAX, CHAT_PRIORITIES, CHAT_TAG_MAX, chatTagOptionsOf, chatTagsChangeOf, chatTagsOf, type ChatTagsChange } from './chat-tags.js';
import { isRecord } from './is-record.js';

export { BROWSER_ACTIONS, BROWSER_KEYS, BROWSER_TOOL, BROWSER_PATH, PHONE_BROWSER_TOOL, browserCommand, isBrowserTool, type BrowserCommand } from './browser.js';

export const SHARE_FILE_TOOL = 'share_file';
export const RENAME_CHAT_TOOL = 'rename_chat';
export const CHAT_TAGS_TOOL = 'chat_tags';

export const CODEX_COMPUTER = 'codex';
export const AGY_COMPUTER = 'agy';

export const servesChatTools = (computer: string | undefined): boolean => {
  const value = (computer ?? '').trim().toLowerCase();
  return value === CODEX_COMPUTER || value === AGY_COMPUTER;
};

export const SHARE_FILE_DESCRIPTION =
  'Send a file or an image from this machine to the people in this metro.box chat. It shows in your reply, where they can open or download it. Give the path of a regular file you can read, 64 MB at most. Name it with name when the file name is not the one people should see.';
export const SHARE_NAME_TEXT = 'The file name people see, when it should differ from the file name on disk.';
export const SHARE_PATH_TEXT = 'The path of the file on this machine, absolute or from your working folder.';
export const SHARE_ABSOLUTE_TEXT = 'The absolute path of the file on this machine, starting with /.';

export const SHARE_REFUSED = {
  missing: 'There is no file at that path.',
  relative: 'Give the absolute path of the file, starting with /.',
  link: 'That path is a link that leads out of your home folder, so it cannot be shared.',
  folder: 'That is a folder. Share a file, or make a zip of the folder first.',
  special: 'That is not a regular file, so it cannot be shared.',
  large: 'That file is over 64 MB, the most a chat file can be.',
  unreadable: 'You cannot read that file, so it cannot be shared.',
  failed: 'That file could not be shared.',
} as const;

export const RENAME_CHAT_DESCRIPTION = `Rename this metro.box chat. Everyone in the chat sees the new title, and a line in the chat says you renamed it. Give a short title that says what the chat is about, ${String(CHAT_TITLE_MAX)} characters at most.`;
export const RENAME_TITLE_TEXT = 'The new title of this chat.';

const PRIORITIES = CHAT_PRIORITIES.join(', ');
export const CHAT_TAGS_DESCRIPTION = `Read or change the status, the priority and the labels of this metro.box chat, and read its project. Everyone in the chat sees them in its sidebar, and a line in the chat says what you changed. Call it with no field to read them. The answer lists what the chat has now and the names the organization already uses: use one of those names when it fits, and make a new one only when none does. A name is one line of ${String(CHAT_TAG_MAX)} characters at most, and a chat has ${String(CHAT_LABELS_MAX)} labels at most. The priority is not a name: it is one of ${PRIORITIES}. You cannot change the project or the members of a chat: a person does that on metro.box.`;
export const NULL_REMOVES = 'null removes it.';
export const EMPTY_REMOVES = 'An empty text removes it.';
export const TAGS_STATUS_TEXT = `The status of this chat, for example where the work stands. A name of ${String(CHAT_TAG_MAX)} characters at most.`;
export const TAGS_PRIORITY_TEXT = 'How urgent this chat is.';
export const TAGS_LABELS_TEXT = 'The full list of labels this chat should have. It replaces the labels the chat has now, so include the ones to keep; an empty list removes them all.';

export interface ToolAnswer {
  text: string;
  isError: boolean;
}

const answer = (text: string, isError = false): ToolAnswer => ({ text, isError });

const TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  html: 'text/html',
  json: 'application/json',
  zip: 'application/zip',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export const typeOfName = (name: string): string => TYPES[extname(name).slice(1).toLowerCase()] ?? 'application/octet-stream';

export interface SharedFile {
  path: string;
  name: string;
  type: string;
}

export function sharedFileOf(path: string, given: unknown): SharedFile {
  const name = fileNameOf(given) ?? fileNameOf(basename(path)) ?? 'file';
  return { path, name, type: typeOfName(extname(name) === '' ? path : name) };
}

const SHARED_PREFIX = 'Shared ';
export const sharedText = (name: string): string => `${SHARED_PREFIX}${name}.`;
export const sharedAnswer = (text: string): boolean => text.startsWith(SHARED_PREFIX);
const argsOf = (raw: unknown): Record<string, unknown> | null => {
  if (isRecord(raw)) return raw;
  if (typeof raw !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

export function sharedBy(tool: string, rawArgs: unknown, ok: boolean, result: string): SharedFile | null {
  const args = argsOf(rawArgs);
  if (tool !== SHARE_FILE_TOOL || !ok || !sharedAnswer(result) || args === null || typeof args.path !== 'string' || !isAbsolute(args.path)) return null;
  return sharedFileOf(resolve(args.path), args.name);
}

export const PARTS_FULL = 'This reply already holds as many parts as it can, so no more files can be added to it.';

export function renameAnswer(raw: string, rename: (title: string) => void): ToolAnswer {
  const title = raw.replace(/\s+/g, ' ').trim();
  if (title === '' || title.length > CHAT_TITLE_MAX) return answer(`A chat title is 1 to ${String(CHAT_TITLE_MAX)} characters.`, true);
  rename(title);
  return answer(`Renamed this chat to "${title}".`);
}

export const TAGS_NO_ANSWER = 'metro.box did not answer in time, so nothing is known to have changed.';
const INVALID = `status is a name of ${String(CHAT_TAG_MAX)} characters at most or null, priority is ${PRIORITIES} or null, and labels a list of ${String(CHAT_LABELS_MAX)} names at most.`;
const NO_PROJECT = 'You cannot change the project of a chat. A person sets it on metro.box.';

export type AskTags = (change: ChatTagsChange) => Promise<unknown>;

const named = (names: readonly string[]): string => (names.length === 0 ? 'none' : names.map((name) => JSON.stringify(name)).join(', '));

function answerText(said: Record<string, unknown>, changing: boolean): string {
  const tags = chatTagsOf(said.tags);
  const options = chatTagOptionsOf(said.options);
  const head = changing ? [said.changed === true ? 'Changed.' : 'Nothing changed: the chat already had these.'] : [];
  return [
    ...head,
    'This chat now has:',
    `Project: ${named(tags.project === null ? [] : [tags.project])}`,
    `Status: ${named(tags.status === null ? [] : [tags.status])}`,
    `Priority: ${named(tags.priority === null ? [] : [tags.priority])}`,
    `Labels: ${named(tags.labels)}`,
    'Names the organization already uses:',
    `Statuses: ${named(options.statuses)}`,
    `Labels: ${named(options.labels)}`,
  ].join('\n');
}

export async function tagsAnswer(args: unknown, ask: AskTags): Promise<ToolAnswer> {
  if (isRecord(args) && args.project !== undefined) return answer(NO_PROJECT, true);
  const change = chatTagsChangeOf(args);
  if (change === null) return answer(INVALID, true);
  const said = await ask(change);
  if (!isRecord(said) || !isRecord(said.tags)) return answer(isRecord(said) && typeof said.error === 'string' ? said.error : TAGS_NO_ANSWER, true);
  return answer(answerText(said, Object.keys(change).length > 0));
}
