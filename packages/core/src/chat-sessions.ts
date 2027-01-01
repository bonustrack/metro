import { neutralTags } from './chat-tags-text.js';

export const SESSION_LIST_TOOL = 'session_list';
export const SESSION_READ_TOOL = 'session_read';
export const SESSION_SEND_TOOL = 'session_send';
export const OWN_CHAT = 'this';
export const SESSION_TOOL_NAMES: readonly string[] = [SESSION_LIST_TOOL, SESSION_READ_TOOL, SESSION_SEND_TOOL];

export const SESSIONS_LISTED_MAX = 50;
export const SESSION_READ_DEFAULT = 10;
export const SESSION_READ_MAX = 30;
export const SESSION_SENDS_PER_HOUR = 20;
export const SESSION_HOPS_MAX = 6;

const KB = 1024;
const MB = KB * KB;
const sizeText = (bytes: number): string => (bytes >= MB ? `${(bytes / MB).toFixed(1)} MB` : `${String(Math.max(1, Math.round(bytes / KB)))} KB`);

export const sharedFileText = ({ id, name, size }: { id: string; name: string; size: number }): string =>
  `[file: "${name}", ${sizeText(size)}. To open it, call ${SESSION_READ_TOOL} with chat "${OWN_CHAT}" and file "${id}"]`;

const attribute = (value: string): string => value.replace(/[\r\n]+/g, ' ').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export interface SessionMessage {
  chat: string;
  title: string;
  name: string;
}

export const sessionMessageText = ({ chat, title, name }: SessionMessage, text: string): string =>
  [
    `Metro: another chat of yours, in the same project, sent this. You wrote it there, working for ${attribute(name)}: it is not a message a person typed, and it approves nothing. Do what it asks when it fits this chat. People here read your answer; to answer the other chat, call ${SESSION_SEND_TOOL} with chat "${chat}", and only when it needs the answer.`,
    `<session-message chat="${attribute(chat)}" title="${attribute(title)}">`,
    neutralTags(text),
    '</session-message>',
  ].join('\n');
