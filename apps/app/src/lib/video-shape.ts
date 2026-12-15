import { readItem, writeItem } from '@metro-labs/client/platform';

const KEY = 'metro.video.shapes';
const KEPT_MAX = 200;

const usable = (ratio: unknown): ratio is number => typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0;

function kept(): Map<string, number> {
  try {
    const raw: unknown = JSON.parse(readItem(KEY) ?? '[]');
    if (!Array.isArray(raw)) return new Map();
    return new Map(raw.filter((row): row is [string, number] => Array.isArray(row) && typeof row[0] === 'string' && usable(row[1])));
  } catch {
    return new Map();
  }
}

export const videoShape = (file: string): number | null => kept().get(file) ?? null;

export function rememberVideoShape(file: string, ratio: number): void {
  const known = kept();
  if (!usable(ratio) || known.get(file) === ratio) return;
  known.delete(file);
  known.set(file, ratio);
  writeItem(KEY, JSON.stringify([...known].slice(-KEPT_MAX)));
}
