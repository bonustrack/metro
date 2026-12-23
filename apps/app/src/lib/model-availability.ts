import type { GatewayWindow } from '@metro-labs/client/api/gateway-usage';
import type { ChatModel } from '@metro-labs/core/chat';
import { usesKey, type ConnectionRow, type ModelSettings } from '@metro-labs/client/api/model';
import { limitingWindow, modelWindows, USAGE_LIMIT } from '@metro-labs/client/api/model-usage';
import { percentLabel } from '@metro-labs/client/api/usage';
import { whenLabel } from '@metro-labs/client/api/when';

const MINUTE_MS = 60_000;
const FRESH_MS = 5 * MINUTE_MS;

export interface Availability {
  reason: string | null;
  usage: string | null;
  checked: string | null;
  warning: boolean;
  spent: boolean;
  windows: GatewayWindow[];
}

const keyAccount = (conn: ConnectionRow): boolean => usesKey(conn.provider) && !conn.subscription;

export function inactiveAccount(conn: ConnectionRow, runner: boolean | null): string | null {
  if (conn.signedOut) return keyAccount(conn) ? 'Key unavailable' : 'Signed out';
  if (conn.provider === 'gemini' && runner === false) return 'Runner unavailable';
  return null;
}

export function restingPick(settings: ModelSettings | undefined, pick: ChatModel | null): boolean {
  if (settings === undefined || pick === null) return false;
  const account = settings.connections.find((one) => one.id === pick.connection);
  return account !== undefined && inactiveAccount(account, settings.runner) !== null;
}

export const staleReading = (w: GatewayWindow, now: number): boolean => !(w.at > 0 && w.at <= now && now < w.at + FRESH_MS);

export function checkedAgo(w: GatewayWindow, now: number): string | null {
  if (!staleReading(w, now)) return null;
  return w.at > 0 && w.at <= now ? whenLabel(new Date(w.at).toISOString(), now) : 'Time unknown';
}

function nextAge(at: number, now: number): number {
  if (at <= 0 || at > now) return Infinity;
  return now < at + FRESH_MS ? at + FRESH_MS : at + (Math.floor((now - at) / MINUTE_MS) + 1) * MINUTE_MS;
}

export function nextUsageChange(windows: GatewayWindow[], now: number): number {
  let next = Infinity;
  for (const w of windows) {
    const reset = w.resetAt === null ? Infinity : Date.parse(w.resetAt);
    if (reset > now) next = Math.min(next, reset);
    next = Math.min(next, nextAge(w.at, now));
  }
  return next;
}

function relevant(w: GatewayWindow, conn: ConnectionRow, id: string, now: number): GatewayWindow[] {
  if (w.connection !== conn.id) return [];
  if (w.resetAt !== null && !(Date.parse(w.resetAt) > now)) return [];
  if (w.label === 'Credits') return [w];
  if (conn.provider === 'gemini' && w.label !== `Model, ${id}`) return [];
  if (keyAccount(conn)) return [];
  return modelWindows([w], conn.provider, id, now).map((window) => ({ ...w, label: window.label }));
}

export const usedWords = (used: number): string => (used > 0.99 && used < 1 ? '>99% used' : percentLabel(used));

function usageWords(used: number, credit: boolean): string | null {
  if (!credit) return usedWords(used);
  if (used >= 1) return 'Key limit reached';
  return used > USAGE_LIMIT ? 'Low credit' : null;
}

export function availability(conn: ConnectionRow | undefined, id: string, runner: boolean | null, readings: GatewayWindow[], now: number): Availability {
  const reason = conn === undefined ? 'Account unavailable' : inactiveAccount(conn, runner);
  const windows = conn === undefined ? [] : readings.flatMap((w) => relevant(w, conn, id, now));
  return statusOf(windows, reason, now);
}

const isSpent = (w: GatewayWindow, now: number): boolean => w.used !== null && w.used >= 1 && (w.resetAt !== null || !staleReading(w, now));

function statusOf(windows: GatewayWindow[], reason: string | null, now: number): Availability {
  const spent = reason === null && windows.some((w) => isSpent(w, now));
  const quiet = { reason, usage: null, checked: null, warning: false, spent, windows };
  if (reason !== null) return quiet;
  const fresh = limitingWindow(windows.filter((w) => !staleReading(w, now)));
  const most = fresh ?? limitingWindow(windows);
  if (most?.used == null) return quiet;
  const credit = most.label === 'Credits';
  const usage = usageWords(most.used, credit);
  if (fresh === null) return { ...quiet, usage, checked: usage === null ? null : checkedAgo(most, now) };
  const limit = credit ? 'Key limit reached' : 'Limit reached';
  return { windows, spent, usage, checked: null, reason: most.used >= 1 ? limit : null, warning: most.used > USAGE_LIMIT };
}
