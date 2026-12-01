import { describe, expect, test } from 'bun:test';
import { limitNote, limitingWindow, missingUsage, modelWindows, usageDetail, usageLabel, usageModel, usageReported, USAGE_LIMIT } from '../src/api/model-usage.js';
import type { UsageWindow } from '../src/api/usage.js';
import { toModelSettings } from '../src/api/model.js';

const NOW = Date.parse('2026-10-05T00:00:00Z');
const LATER = '2026-10-08T07:00:00Z';
const window = (label: string, used: number | null, resetAt: string | null = LATER): UsageWindow => ({ label, used, resetAt, detail: null });
const focus = (windows: UsageWindow[], model = 'claude-fable-5-1'): UsageWindow | null => limitingWindow(modelWindows(windows, 'anthropic', model, NOW));

describe('usage for the selected model', () => {
  test('a full Opus bucket does not hide available Fable usage', () => {
    const windows = [window('Weekly, Opus', 1), window('Weekly, Fable', 0.08), window('Weekly', 0.4)];
    expect(focus(windows)).toMatchObject({ label: 'Weekly, all models', used: 0.4 });
    expect(focus(windows, 'claude-opus-5-5')?.used).toBe(1);
    expect(focus(windows, 'claude-opusplus-5-5')?.used).toBe(0.4);
  });

  test('a full shared week still blocks Fable, including answers from older boxes', () => {
    for (const label of ['Weekly', 'Weekly, all models']) {
      const limited = focus([window(label, 1), window('Weekly, Fable', 0.08)]);
      expect(limited).toMatchObject({ label: 'Weekly, all models', used: 1 });
      expect((limited?.used ?? 0) > USAGE_LIMIT).toBe(true);
    }
    expect(usageLabel('Weekly', 'codex')).toBe('Weekly');
  });

  test('a quota of one exact model counts only for that model, and reads as the model on the account page', () => {
    const windows = [window('Model, gemini-3-pro', 0.97), window('Model, gemini-3-pro-preview', 0.1)];
    expect(limitingWindow(modelWindows(windows, 'gemini', 'gemini-3-pro', NOW))).toMatchObject({ label: 'Model quota', used: 0.97 });
    expect(limitingWindow(modelWindows(windows, 'gemini', 'gemini-3-pro-preview', NOW))?.used).toBe(0.1);
    expect(modelWindows(windows, 'gemini', 'gemini-3-flash', NOW)).toEqual([]);
    expect(usageLabel('Model, gemini-3-pro', 'gemini')).toBe('gemini-3-pro');
    expect(missingUsage('gemini')).toContain('Google has not reported a quota');
  });

  test('a model bucket can be the limiting window and 95% is not over the switch limit', () => {
    const limited = focus([window('Weekly', 0.4), window('Weekly, Fable 5.1', 0.95)]);
    expect(limited?.used).toBe(0.95);
    expect((limited?.used ?? 0) > USAGE_LIMIT).toBe(false);
  });

  test('reset, unknown and per-minute limits do not block or inflate the bar', () => {
    expect(focus([window('Weekly', 1, new Date(NOW).toISOString()), window('Credits', null), window('Tokens per minute', 1)])).toBeNull();
    expect(focus([])).toBeNull();
    expect(limitNote(window('Credits', 0.2, null))).toBe('Credits');
  });

  test('zero, unavailable and reset readings remain different', () => {
    expect(focus([window('Weekly', 0)])?.used).toBe(0);
    expect(missingUsage('codex')).toContain('ChatGPT has not reported a limit');
    expect(missingUsage('bedrock')).toContain('not reported by Bedrock');
    expect(missingUsage('anthropic')).toContain('No reading reported yet');
    expect(missingUsage('routeway')).toBe('Usage shows on routeway.ai.');
    const usage = { at: new Date(NOW).toISOString(), windows: [window('Weekly', 0.7, new Date(NOW).toISOString())], note: null, tally: null };
    expect(usageDetail(usage, 'codex', 'gpt-6-astra', NOW)).toContain('Usage window reset');
    const withTally = { ...usage, tally: { requests: 2, input: 10, output: 5, cached: 0, since: usage.at } };
    const resetWithTally = usageDetail(withTally, 'codex', 'gpt-6-astra', NOW);
    expect(resetWithTally).toContain('2 requests');
    expect(resetWithTally).toContain('Usage window reset. Waiting for a new reading.');
    expect(usageDetail(usage, 'openrouter', 'openai/gpt-other', NOW)).toContain('Usage window reset');
  });

  test('reports carry their age without dating a tally as a provider reading', () => {
    const usage = { at: new Date(NOW).toISOString(), windows: [window('Weekly', 0.5)], note: null, tally: null };
    expect(usageReported(usage, NOW)).toStartWith('Last report ');
    expect(usageReported(usage, NOW)).not.toContain('out of date');
    expect(usageReported(usage, NOW + 5 * 60_000)).toContain('May be out of date');
    expect(usageReported({ ...usage, at: 'invalid' }, NOW)).toBe('Report time unavailable.');
    expect(usageReported({ ...usage, windows: [] }, NOW)).toBeNull();
    const tally = { requests: 2, input: 10, output: 5, cached: 0, since: usage.at };
    expect(usageDetail({ ...usage, windows: [], tally }, 'bedrock', '', NOW)).toContain('No current usage limit reported');
    expect(usageDetail({ ...usage, windows: [], tally }, 'routeway', 'claude-sonnet-5.5', NOW)).toEndWith(' · Usage shows on routeway.ai.');
    expect(usageDetail({ ...usage, windows: [{ ...window('Credits', null), detail: '$4 remaining' }] }, 'openrouter', '', NOW)).toBe('$4 remaining');
  });

  test('a step with no model uses its resolved chain model, then the last request on it, never another connection', () => {
    const settings = toModelSettings({
      route: 'c1', model: '', fallbacks: [],
      connections: [{ id: 'c1', provider: 'anthropic', label: 'Claude' }],
      chain: [{ connection: 'c1', model: 'claude-opus-5-5', used: 0.4, hold: null, active: true }],
      lastServed: { connection: 'c2', provider: 'anthropic', model: 'claude-other', at: new Date(NOW).toISOString() },
    });
    expect(usageModel(settings, { connection: 'c1', model: '' })).toBe('claude-opus-5-5');
    expect(usageModel(settings, { connection: 'c1', model: 'claude-fable-5-1' })).toBe('claude-fable-5-1');
    expect(usageModel(settings, { connection: 'c3', model: '' })).toBe('');
    expect(usageModel(settings, { connection: 'c2', model: '' })).toBe('claude-other');
  });
});
