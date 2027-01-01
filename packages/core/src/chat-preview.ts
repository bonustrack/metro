import { chatFilesOf, chatReplyOf, type ChatFile, type ChatPart } from './chat.js';
import { isRecord } from './is-record.js';

export const CHAT_PREVIEW_MAX = 160;

export type ChatPreviewRole = 'user' | 'assistant' | 'aside';

export interface ChatLastMessage {
  role: ChatPreviewRole;
  author: string | null;
  agent?: string;
  text: string;
}

const ROLES: ReadonlySet<string> = new Set(['user', 'assistant', 'aside']);

const clean = (raw: string): string => Array.from(raw.replace(/\s+/g, ' ').trim()).slice(0, CHAT_PREVIEW_MAX).join('').trim();

const filesLabel = (files: readonly ChatFile[]): string => (files.length === 1 ? (files[0]?.name ?? '') : files.length > 1 ? `${String(files.length)} files` : '');

type Shown = (text: string) => string;

function textFromParts(parts: readonly ChatPart[], allowNote: boolean, shown: Shown): string {
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = parts[i];
    if (part?.type !== 'text' || (!allowNote && part.note === true)) continue;
    const text = clean(shown(part.text));
    if (text !== '') return text;
  }
  return '';
}

function fileFromParts(parts: readonly ChatPart[]): string {
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = parts[i];
    if (part?.type === 'file') return clean(part.file.name);
  }
  return '';
}

function assistantPreview(body: unknown, shown: Shown): string | null {
  const reply = chatReplyOf(body);
  if (reply === null) return null;
  const text = textFromParts(reply.parts, false, shown) || textFromParts(reply.parts, true, shown) || fileFromParts(reply.parts) || (reply.error === null ? '' : clean(reply.error));
  return text === '' ? null : text;
}

function userPreview(body: unknown, shown: Shown): string | null {
  if (!isRecord(body)) return null;
  const text = typeof body.text === 'string' ? clean(shown(body.text)) : '';
  if (text !== '') return text;
  const label = clean(filesLabel(chatFilesOf(body.files) ?? []));
  return label === '' ? null : label;
}

export function previewTextOf(role: ChatPreviewRole, body: unknown, shown: Shown = (text) => text): string | null {
  return role === 'assistant' ? assistantPreview(body, shown) : userPreview(body, shown);
}

export function chatLastMessageOf(raw: unknown): ChatLastMessage | null {
  if (!isRecord(raw) || typeof raw.role !== 'string' || !ROLES.has(raw.role) || typeof raw.text !== 'string') return null;
  const text = clean(raw.text);
  if (text === '') return null;
  const author = typeof raw.author === 'string' && raw.author !== '' ? raw.author : null;
  return { role: raw.role as ChatPreviewRole, author, text, ...(typeof raw.agent === 'string' && raw.agent !== '' ? { agent: raw.agent } : {}) };
}
