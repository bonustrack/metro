import { isDeepStrictEqual } from 'node:util';
import { isRecord } from '@metro-labs/core/is-record';

export const PREVIEW_MAX = 100_000;

function previewInput(preview: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(preview);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export const previewMatches = (preview: string, args: Record<string, unknown>): boolean => isDeepStrictEqual(previewInput(preview), args);
