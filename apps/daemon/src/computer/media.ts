import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';

export const IMAGE_MAX = 3_750_000;
export const PDF_MAX = 10 * 1024 * 1024;

export type ComputerContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'resource'; resource: { uri: string; mimeType: string; blob: string } };

export interface ComputerResult {
  content: ComputerContent[];
  isError?: boolean;
}

export interface MediaKind {
  mimeType: string;
  label: string;
  max: number;
  holds: (bytes: Buffer) => boolean;
}

const startsWith = (bytes: Buffer, at: number, ...expected: number[]): boolean => expected.every((byte, i) => bytes[at + i] === byte);

const ascii = (text: string): number[] => [...Buffer.from(text, 'latin1')];

const PNG: MediaKind = { mimeType: 'image/png', label: 'PNG image', max: IMAGE_MAX, holds: (b) => startsWith(b, 0, 0x89, ...ascii('PNG\r\n'), 0x1a, 0x0a) };
const JPEG: MediaKind = { mimeType: 'image/jpeg', label: 'JPEG image', max: IMAGE_MAX, holds: (b) => startsWith(b, 0, 0xff, 0xd8, 0xff) };
const GIF: MediaKind = { mimeType: 'image/gif', label: 'GIF image', max: IMAGE_MAX, holds: (b) => startsWith(b, 0, ...ascii('GIF87a')) || startsWith(b, 0, ...ascii('GIF89a')) };
const WEBP: MediaKind = { mimeType: 'image/webp', label: 'WebP image', max: IMAGE_MAX, holds: (b) => startsWith(b, 0, ...ascii('RIFF')) && startsWith(b, 8, ...ascii('WEBP')) };
const PDF: MediaKind = { mimeType: 'application/pdf', label: 'PDF', max: PDF_MAX, holds: (b) => startsWith(b, 0, ...ascii('%PDF-')) };

const KINDS = new Map<string, MediaKind>([
  ['.png', PNG],
  ['.jpg', JPEG],
  ['.jpeg', JPEG],
  ['.gif', GIF],
  ['.webp', WEBP],
  ['.pdf', PDF],
]);

export const mediaKindOf = (path: string): MediaKind | undefined => KINDS.get(extname(path).toLowerCase());

export function mediaAnswer(path: string, kind: MediaKind, bytes: Buffer): ComputerResult {
  const said = { type: 'text' as const, text: `${path}: ${kind.label}, ${String(bytes.length)} bytes` };
  const data = bytes.toString('base64');
  if (kind === PDF) return { content: [said, { type: 'resource', resource: { uri: pathToFileURL(path).href, mimeType: kind.mimeType, blob: data } }] };
  return { content: [said, { type: 'image', data, mimeType: kind.mimeType }] };
}
