import { isRecord } from './is-record.js';

export interface ChatImageFacts {
  width?: number;
  height?: number;
  preview?: string;
}

interface PlainFile {
  id: string;
  name: string;
  type: string;
  size: number;
}

const IMAGE_SIDE_MAX = 100_000;
const IMAGE_PREVIEW_MAX = 4_000;
const IMAGE_PREVIEW_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

const sideOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= IMAGE_SIDE_MAX ? value : null);

export function chatImageFactsOf(raw: unknown): ChatImageFacts {
  if (!isRecord(raw)) return {};
  const width = sideOf(raw.width);
  const height = sideOf(raw.height);
  const { preview } = raw;
  return {
    ...(width === null || height === null ? {} : { width, height }),
    ...(typeof preview === 'string' && preview.length <= IMAGE_PREVIEW_MAX && IMAGE_PREVIEW_RE.test(preview) ? { preview } : {}),
  };
}

export const plainFile = ({ id, name, type, size }: PlainFile): PlainFile => ({ id, name, type, size });

export function withoutPreview<T extends ChatImageFacts>(file: T): T {
  const rest = { ...file };
  delete rest.preview;
  return rest;
}
