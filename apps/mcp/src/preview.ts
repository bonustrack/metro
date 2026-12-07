import { canonicalJson } from '@metro-labs/http/args-digest';

export const PREVIEW_MAX = 1000;

const ELLIPSIS = '…';

export function previewOf(args: Record<string, unknown>): string {
  const points = Array.from(canonicalJson(args));
  return points.length <= PREVIEW_MAX ? points.join('') : `${points.slice(0, PREVIEW_MAX - 1).join('')}${ELLIPSIS}`;
}

export function previewInBytes(args: Record<string, unknown>, bytes: number): string {
  const full = canonicalJson(args);
  if (Buffer.byteLength(full, 'utf8') <= bytes) return full;
  const room = bytes - Buffer.byteLength(ELLIPSIS, 'utf8');
  const kept: string[] = [];
  let size = 0;
  for (const point of full) {
    size += Buffer.byteLength(point, 'utf8');
    if (size > room) break;
    kept.push(point);
  }
  return `${kept.join('')}${ELLIPSIS}`;
}
