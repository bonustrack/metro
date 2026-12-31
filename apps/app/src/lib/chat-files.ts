import { CHAT_FILE_MAX, CHAT_FILES_MAX, fileNameOf, fileTypeOf, INLINE_IMAGE_TYPES, type ChatFile } from '@metro-labs/core/chat';
import type { ChatFileBody } from '@metro-labs/client/api/chat-files';
import type { ChatFileInput } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';

const CHAT_FILES_SINCE = '0.1.0-beta.343';
const LARGER_FILES_SINCE = '0.1.0-beta.410';
const KB = 1024;
const MB = KB * KB;
const OLDER_BOX_FILE_MAX = 20 * MB;

export interface PickedFile {
  key: string;
  name: string;
  type: string;
  size: number;
  preview: string | null;
  body: () => Promise<ChatFileBody>;
}

interface RawPick {
  name: string | null | undefined;
  type: string | null | undefined;
  size: number;
  preview: (type: string, name: string) => string | null;
  body: () => Promise<ChatFileBody>;
}

let picks = 0;

export const isInlineImage = (type: string): boolean => INLINE_IMAGE_TYPES.has(type.toLowerCase());

export type MediaKind = 'video' | 'audio';

const VIDEO_NAMES = new Set(['mp4', 'm4v', 'mov', 'webm']);
const AUDIO_NAMES = new Set(['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'opus', 'flac']);

const extensionOf = (name: string): string => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '');

export function mediaKind(file: { name: string; type: string }): MediaKind | null {
  const type = file.type.toLowerCase();
  if (type.startsWith('video/')) return 'video';
  if (type.startsWith('audio/')) return 'audio';
  const extension = extensionOf(file.name);
  if (VIDEO_NAMES.has(extension)) return 'video';
  return AUDIO_NAMES.has(extension) ? 'audio' : null;
}

export const canOpen = (name: string, type: string): boolean => isInlineImage(type) || mediaKind({ name, type }) === 'video';

export function clockWords(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours > 0 ? `${String(hours)}:${String(minutes).padStart(2, '0')}:${seconds}` : `${String(minutes)}:${seconds}`;
}

export function pickedFile(raw: RawPick): PickedFile {
  picks += 1;
  const type = fileTypeOf(raw.type);
  const name = fileNameOf(raw.name) ?? 'file';
  return { key: `pick-${String(picks)}`, name, type, size: raw.size, preview: raw.preview(type, name), body: raw.body };
}

export function sizeWords(bytes: number): string {
  if (bytes < KB) return `${String(bytes)} B`;
  if (bytes < MB) return `${String(Math.round(bytes / KB))} KB`;
  const mb = bytes / MB;
  return `${mb < 10 ? mb.toFixed(1) : String(Math.round(mb))} MB`;
}

export function fileKindWords(name: string, type: string): string {
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot + 1) : '';
  if (extension !== '') return extension.toUpperCase();
  const sub = type.split('/')[1]?.split(/[+;]/)[0] ?? '';
  return sub === '' ? 'File' : sub.toUpperCase();
}

export const fileLine = (file: { name: string; type: string; size: number }): string => `${fileKindWords(file.name, file.type)} · ${sizeWords(file.size)}`;

export interface Added {
  files: PickedFile[];
  refused: string | null;
}

export function addPicked(now: readonly PickedFile[], picked: readonly PickedFile[], max: number): Added {
  const fitting = picked.filter((file) => file.size <= max);
  const room = Math.max(0, CHAT_FILES_MAX - now.length);
  const kept = fitting.slice(0, room);
  const big = picked.find((file) => file.size > max);
  const refused =
    big !== undefined
      ? `${big.name} is larger than ${sizeWords(max)}, the most one file can be.`
      : kept.length < fitting.length
        ? `A message can carry ${String(CHAT_FILES_MAX)} files at most.`
        : null;
  return { files: [...now, ...kept], refused };
}

export const fileInputOf = (file: PickedFile): ChatFileInput => ({ name: file.name, type: file.type, size: file.size });

export interface HeldFile {
  file: ChatFile;
  picked: PickedFile;
}

export function pairFiles(sent: readonly ChatFile[], picked: readonly PickedFile[]): HeldFile[] {
  return sent.flatMap((file, index) => {
    const local = picked[index];
    return local !== undefined && local.size === file.size ? [{ file, picked: local }] : [];
  });
}

export const filesAllowed = (status: ServerStatus | undefined): boolean => !olderThan(status?.version ?? null, CHAT_FILES_SINCE);

export const fileMaxOf = (status: ServerStatus | undefined): number => (olderThan(status?.version ?? null, LARGER_FILES_SINCE) ? OLDER_BOX_FILE_MAX : CHAT_FILE_MAX);
