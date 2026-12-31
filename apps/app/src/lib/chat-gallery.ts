import type { ChatFile, ChatPart } from '@metro-labs/core/chat';
import type { ChatMessage } from '@metro-labs/client/api/chats';
import { isInlineImage, type PickedFile } from './chat-files.js';
import { answeredIds } from './chat-order.js';

export interface GalleryImage {
  file: ChatFile;
  settled: boolean;
  message: string | null;
}

export interface PickedImage {
  file: { id: string };
  name: string;
  uri: string;
  video: boolean;
}

interface GallerySource {
  messages: readonly ChatMessage[];
  live: readonly ChatPart[] | null;
  liveAfter: string | null;
  post: readonly ChatPart[] | null;
}

const SWIPE_MIN = 48;
const SWIPE_SLANT = 1.5;

const partImages = (parts: readonly ChatPart[]): GalleryImage[] =>
  parts.flatMap((part) => (part.type === 'file' && isInlineImage(part.file.type) ? [{ file: part.file, settled: true, message: null }] : []));

function messageImages(message: ChatMessage, answered: ReadonlySet<string>): GalleryImage[] {
  if (message.role === 'user') return message.files.filter((file) => isInlineImage(file.type)).map((file) => ({ file, settled: answered.has(message.id), message: message.id }));
  return message.role === 'assistant' ? partImages(message.reply?.parts ?? []) : [];
}

function firstOfEach(images: readonly GalleryImage[]): GalleryImage[] {
  const seen = new Set<string>();
  return images.filter((image) => {
    if (seen.has(image.file.id)) return false;
    seen.add(image.file.id);
    return true;
  });
}

export function galleryImages({ messages, live, liveAfter, post }: GallerySource): GalleryImage[] {
  const answered = answeredIds(messages);
  const after = live !== null && liveAfter !== null && messages.some((message) => message.id === liveAfter) ? liveAfter : null;
  const images: GalleryImage[] = [];
  for (const message of messages) {
    images.push(...messageImages(message, answered));
    if (live !== null && message.id === after) images.push(...partImages(live));
  }
  if (live !== null && after === null) images.push(...partImages(live));
  if (post !== null) images.push(...partImages(post));
  return firstOfEach(images);
}

export const pickedImages = (files: readonly PickedFile[]): PickedImage[] =>
  files.flatMap((picked) => (picked.preview === null ? [] : [{ file: { id: picked.key }, name: picked.name, uri: picked.preview, video: !isInlineImage(picked.type) }]));

export function galleryStep<T extends { file: { id: string } }>(images: readonly T[], id: string, delta: number): T | null {
  const at = images.findIndex((image) => image.file.id === id);
  return at < 0 ? null : (images[at + delta] ?? null);
}

export function galleryKeyStep(key: string | null): number {
  if (key === 'ArrowLeft') return -1;
  return key === 'ArrowRight' ? 1 : 0;
}

export function swipeStep(dx: number, dy: number): number {
  if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * SWIPE_SLANT) return 0;
  return dx < 0 ? 1 : -1;
}
