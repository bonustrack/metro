import { describe, expect, test } from 'bun:test';
import type { GatewayWindow } from '@metro-labs/client/api/gateway-usage';
import { toConnection, type ConnectionRow, type Provider } from '@metro-labs/client/api/model';
import { availability, nextUsageChange, shownStatus } from '../src/lib/model-availability.ts';

const NOW = Date.parse('2026-12-22T12:00:00Z');
const ID = 'connExample';
const MODEL = 'gemini-4-neon-high';
const OLD = NOW - 300_000;
const conn = (provider: Provider, extra: Partial<ConnectionRow> = {}): ConnectionRow => {
  const row = toConnection({ id: ID, provider, label: 'Work', ...extra });
  if (row === null) throw new Error('Invalid fixture');
  return row;
};
const w = (label: string, used: number | null, extra: Partial<GatewayWindow> = {}): GatewayWindow => ({ connection: ID, label, used, resetAt: null, at: NOW, detail: null, ...extra });

describe('model picker availability', () => {
  test('the highest relevant account window wins, never a different account, model or unrelated rate limit', () => {
    const claude = conn('anthropic', { subscription: true });
    const reports = [w('Weekly', 0.48), w('5-hour window', 0.22), w('Weekly, Sonnet', 0.96), w('Tokens per minute', 1), w('Weekly', 1, { connection: 'connOther01' })];
    const opus = availability(claude, 'claude-opus-5-5', true, reports, NOW);
    expect([opus.usage, opus.reason, opus.warning, opus.windows.length]).toEqual(['48% used', null, false, 2]);
    const sonnet = availability(claude, 'claude-sonnet-4-6', true, reports, NOW);
    expect([sonnet.usage, sonnet.reason, sonnet.warning]).toEqual(['96% used', null, true]);
    expect(availability(conn('anthropic'), 'claude-sonnet-4-6', true, reports, NOW).usage).toBeNull();
    const gemini = conn('gemini');
    const quotas = [w(`Model, ${MODEL}`, 1), w('Model, gemini-4-neon-low', 0.2)];
    expect(availability(gemini, MODEL, true, quotas, NOW).reason).toBe('Limit reached');
    expect(availability(gemini, 'gemini-4-neon-low', true, quotas, NOW).usage).toBe('20% used');
    expect(availability(gemini, 'gemini-4-neon', true, quotas, NOW).usage).toBeNull();
    const unused = availability(gemini, MODEL, true, [w(`Model, ${MODEL}`, 0, { resetAt: new Date(NOW + 7_200_000).toISOString() })], NOW);
    expect([unused.usage, unused.resets, unused.spent, unused.reason]).toEqual(['0% used', 'Resets in 2 h', false, null]);
  });

  test('a quota blocks only while fresh, before reset, and actually full', () => {
    const codex = conn('codex');
    const resetAt = new Date(NOW + 1000).toISOString();
    const full = w('Weekly', 1, { resetAt });
    const check = (windows: GatewayWindow[], at = NOW) => availability(codex, 'gpt-6.3-astra', true, windows, at);
    expect(check([full]).reason).toBe('Limit reached');
    expect(nextUsageChange([full], NOW)).toBe(NOW + 1000);
    expect(nextUsageChange([w('Weekly', 1)], NOW)).toBe(NOW + 300_000);
    expect(check([full], NOW + 1000).usage).toBeNull();
    expect(check([w('Weekly', 0.95)]).warning).toBe(false);
    expect(check([w('Weekly', 0.999)]).usage).toBe('>99% used');
    for (const [at, checked] of [[OLD, 'Checked 5 min ago'], [NOW - 7_200_000, 'Checked 2 h ago'], [0, 'Check time unknown'], [NOW + 1, 'Check time unknown']] as const) {
      const stale = { ...full, at };
      expect(check([stale]).reason).toBeNull();
      expect([check([stale]).usage, check([stale]).checked]).toEqual(['100% used', checked]);
      expect([check([stale, w('5-hour window', 0.01)]).usage, check([stale, w('5-hour window', 0.01)]).checked]).toEqual(['1% used', null]);
    }
    expect(nextUsageChange([w('Weekly', 0.4, { at: OLD - 20_000 })], NOW)).toBe(NOW + 40_000);
    expect(nextUsageChange([w('Weekly', 0.4, { at: 0 })], NOW)).toBe(Infinity);
    expect(check([w('Weekly', null)]).usage).toBeNull();
    expect(check([]).usage).toBeNull();
  });

  test('the reset is the one of the shown limit, or of the last full limit to free up, and counts down', () => {
    const inMs = (ms: number): string => new Date(NOW + ms).toISOString();
    const HOUR = 3_600_000;
    const resets = (...windows: GatewayWindow[]) => availability(conn('codex'), 'gpt-6.3', true, windows, NOW).resets;
    const day = w('5-hour window', 0.2, { resetAt: inMs(2.25 * HOUR) });
    expect(resets(day)).toBe('Resets in 2 h 15 min');
    expect(resets({ ...day, at: OLD })).toBe('Resets in 2 h 15 min');
    expect(resets(day, w('Weekly', 0.6, { resetAt: inMs(48 * HOUR) }))).toMatch(/^Resets \w{3} /);
    expect(resets(w('Weekly', 0.6, { resetAt: inMs(160 * HOUR) }))).toBe('Resets Dec 29');
    expect(resets(w('5-hour window', 1, { resetAt: inMs(HOUR) }), w('Weekly', 1, { resetAt: inMs(3 * HOUR) }))).toBe('Resets in 3 h');
    expect(resets(w('5-hour window', 1, { resetAt: inMs(HOUR) }), w('Weekly', 1))).toBeNull();
    expect(resets(w('Weekly', 0.6))).toBeNull();
    expect(nextUsageChange([w('Weekly', 0.6, { resetAt: inMs(90_000) })], NOW)).toBe(NOW + 30_000);
    expect(nextUsageChange([w('Weekly', 0.6, { resetAt: inMs(24 * HOUR + 5000) })], NOW)).toBe(NOW + 5000);
  });

  test('no credit means full now, or full at the last reading with its reset still ahead', () => {
    const spent = (window: GatewayWindow, extra: Partial<ConnectionRow> = {}) => availability(conn('codex', extra), 'gpt-6.3', true, [window], NOW).spent;
    const resetAt = new Date(NOW + 1000).toISOString();
    expect(spent(w('Weekly', 1))).toBe(true);
    expect(spent(w('Weekly', 1, { at: OLD, resetAt }))).toBe(true);
    expect(spent(w('Weekly', 1, { at: OLD }))).toBe(false);
    expect(spent(w('Weekly', 1, { resetAt: new Date(NOW).toISOString() }))).toBe(false);
    expect(spent(w('Weekly', 0.999))).toBe(false);
    expect(spent(w('Credits', null))).toBe(false);
    expect(spent(w('Weekly', 1), { signedOut: true })).toBe(false);
  });

  test('key credit is not a quota percentage, and a balance alone is not a limit', () => {
    const router = conn('openrouter');
    const check = (used: number | null, at = NOW) => availability(router, 'openai/gpt-5', null, [w('Credits', used, { at, detail: '$1 left' })], NOW);
    expect(check(null).usage).toBeNull();
    expect(check(null).windows[0]?.detail).toBe('$1 left');
    expect(check(0.5).usage).toBeNull();
    expect(check(0.951).usage).toBe('Low credit');
    expect(check(1).reason).toBe('Key limit reached');
    expect(check(1, OLD).reason).toBeNull();
    expect(availability(router, 'openai/gpt-5', null, [w('Weekly', 1)], NOW).usage).toBeNull();
    expect(availability({ ...router, signedOut: true }, 'openai/gpt-5', null, [], NOW).reason).toBe('Key unavailable');
  });

  test('positive evidence of inactivity wins over readings; an unknown runner is not a refusal', () => {
    const windows = [w(`Model, ${MODEL}`, 1)];
    expect(availability(conn('gemini', { signedOut: true }), MODEL, false, windows, NOW).reason).toBe('Signed out');
    expect(availability(conn('gemini'), MODEL, false, windows, NOW).reason).toBe('Runner unavailable');
    expect(availability(conn('gemini'), MODEL, null, [], NOW).reason).toBeNull();
    expect(availability(conn('codex'), 'gpt-6.3', false, [], NOW).reason).toBeNull();
    expect(availability(undefined, MODEL, true, [], NOW).reason).toBe('Account unavailable');
  });

  test('a row says one thing: nothing when unused, the reset when full, the age when the reading is old', () => {
    const resetAt = new Date(NOW + 7_200_000).toISOString();
    const shown = (used: number, at = NOW, extra: Partial<ConnectionRow> = {}) => shownStatus(availability(conn('codex', extra), 'gpt-6.3-astra', true, [w('Weekly', used, { resetAt, at })], NOW));
    expect(shown(0)).toBeNull();
    expect(shown(0, OLD)).toBeNull();
    expect(shown(0.35)).toBe('35% used');
    expect(shown(0.35, NOW - 18_000_000)).toBe('35% used · 5 h ago');
    expect(shown(1)).toBe('Resets in 2 h');
    expect(shown(1, NOW, { signedOut: true })).toBe('Signed out');
    expect(shownStatus(availability(conn('codex'), 'gpt-6.3-astra', true, [w('Weekly', 1)], NOW))).toBe('Limit reached');
  });
});
