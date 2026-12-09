import { isRecord } from '@metro-labs/core/is-record';
import { stringOf } from '@metro-labs/http/api-http';
import { whenFrom } from './usage.js';

export const PLAN_LIMIT = 'subscription_sharing_usage_limit_exceeded';
const PLAN_LIMITS = new Set(['usage_limit_reached', PLAN_LIMIT]);
const REACHED = 'x-codex-rate-limit-reached-type';

type Fields = Record<string, unknown>;

export interface OverLimit {
  resetAt: number | null;
}

export function errorOf(text: string): Fields {
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) && isRecord(parsed.error) ? parsed.error : {};
  } catch {
    return {};
  }
}

const textOf = (value: unknown): string | null => (typeof value === 'number' || typeof value === 'string' ? String(value) : null);

function future(raw: string | null, now: number, relative: boolean): number | null {
  const iso = whenFrom(raw, new Date(now), relative);
  const ms = iso === null ? Number.NaN : Date.parse(iso);
  return Number.isFinite(ms) && ms > now ? ms : null;
}

const resetOf = (error: Fields, headers: Headers | null, now: number): number | null =>
  future(textOf(error.resets_at), now, false) ?? future(textOf(error.resets_in_seconds), now, true) ?? future(headers?.get('retry-after') ?? null, now, true);

export function overLimit(error: Fields, headers: Headers | null, now = Date.now()): OverLimit | null {
  const named = PLAN_LIMITS.has(stringOf(error.code)) || PLAN_LIMITS.has(stringOf(error.type));
  if (!named && (headers?.get(REACHED) ?? '') === '') return null;
  return { resetAt: resetOf(error, headers, now) };
}
