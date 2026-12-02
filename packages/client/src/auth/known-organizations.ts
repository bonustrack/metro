import { isSlugSegment } from '@metro-labs/core/route-segments';
import { readItem, writeItem } from '../platform.js';

const KEY = 'metro.organizations';
const MAX = 100;

let known: ReadonlySet<string> | null = null;

function stored(): string[] {
  try {
    const raw: unknown = JSON.parse(readItem(KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((slug): slug is string => typeof slug === 'string' && isSlugSegment(slug)).slice(0, MAX) : [];
  } catch {
    return [];
  }
}

export function isKnownOrganization(slug: string): boolean {
  known ??= new Set(stored());
  return known.has(slug);
}

export function rememberOrganizations(slugs: readonly (string | null)[]): void {
  const kept = [...new Set(slugs.filter((slug): slug is string => slug !== null && isSlugSegment(slug)))].slice(0, MAX);
  known = new Set(kept);
  writeItem(KEY, kept.length === 0 ? null : JSON.stringify(kept));
}

export function forgetOrganizations(): void {
  known = new Set();
  writeItem(KEY, null);
}
