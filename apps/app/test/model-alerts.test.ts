import { describe, expect, test } from 'bun:test';
import type { ModelAlert } from '@metro-labs/client/api/agent-alerts';
import type { ClaudeSessionStatus } from '@metro-labs/client/api/claude-box';
import { routeHash } from '@metro-labs/client/route';
import { agentLine, remoteLine, type LineFacts } from '../src/lib/agent-line.ts';
import { healthFix } from '../src/lib/agent-health.ts';
import { alertOf, alertsShown, alertTarget, alertWords, sinceWords } from '../src/lib/model-alerts.ts';

const NOW = new Date(2026, 11, 9, 17, 30).getTime();
const SINCE = new Date(2026, 11, 9, 15, 12).getTime();
const live = { state: 'live', version: '0.1.0-beta.359', owner: null } as const;
const lisa: ModelAlert = { agent: 'agentlisa01', since: SINCE, reason: 'rate_limited', failures: 42 };
const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const facts = (over: Partial<LineFacts>): LineFacts => ({ status: live, booting: null, waiting: 0, ask: null, setup: null, trouble: null, session: undefined, alert: null, now: NOW, ...over });
const session = (over: Partial<ClaudeSessionStatus>): ClaudeSessionStatus => ({
  name: 'metro', running: true, legacyRunner: false, autostart: true, blocked: null, lastStartedAt: null, lastError: null, activity: null, ...over,
});
const loggedOut = { station: 'whatsapp', accountId: 'waLisa00001', status: { state: 'logged_out' as const, reason: 'WhatsApp removed this linked device.', since: NOW } };

describe('the words of a model alert', () => {
  test('say since when and why in plain words, for each reason', () => {
    expect(alertWords(lisa, NOW)).toEqual({
      line: `Model calls failing since ${clock(SINCE)}: over the plan's limit or rate limit`,
      title: 'Model calls failing',
      note: `42 calls have failed since ${clock(SINCE)}: over the plan's limit or rate limit.`,
    });
    expect(alertWords({ ...lisa, reason: 'refused' }, NOW).line).toBe(`Model calls failing since ${clock(SINCE)}: the provider refused the account`);
    expect(alertWords({ ...lisa, reason: 'provider_error' }, NOW).line).toBe(`Model calls failing since ${clock(SINCE)}: the provider had errors`);
    expect(alertWords({ ...lisa, reason: 'no_route', failures: 1 }, NOW).note).toBe(`1 call has failed since ${clock(SINCE)}: no model is set up.`);
  });

  test('an outcome the page does not know yet drops the reason rather than showing a code', () => {
    expect(alertWords({ ...lisa, reason: 'overloaded' }, NOW)).toMatchObject({ line: `Model calls failing since ${clock(SINCE)}`, note: `42 calls have failed since ${clock(SINCE)}.` });
  });

  test('a failure from before midnight says yesterday, an older one its date', () => {
    const lastNight = new Date(2026, 11, 8, 22, 5).getTime();
    expect(sinceWords(lastNight, NOW)).toBe(`yesterday ${clock(lastNight)}`);
    const older = new Date(2026, 11, 6, 9, 0).getTime();
    expect(sinceWords(older, NOW)).toBe(`${new Date(older).toLocaleDateString([], { month: 'short', day: 'numeric' })} ${clock(older)}`);
  });

  test('link to the agent’s Gateway page', () => {
    expect(alertTarget('lisa')).toEqual({ kind: 'model', project: 'lisa' });
    expect(routeHash(alertTarget('lisa'))).toBe(routeHash({ kind: 'model', project: 'lisa' }));
  });
});

describe('who sees a model alert', () => {
  test('only an admin, and only from a read that worked', () => {
    expect(alertsShown('admin')).toBe(true);
    expect(alertsShown('member')).toBe(false);
    expect(alertsShown(undefined)).toBe(false);
    expect(alertOf({ shown: false, alerts: [lisa], failed: false }, lisa.agent)).toBeNull();
    expect(alertOf({ shown: true, alerts: undefined, failed: false }, lisa.agent)).toBeUndefined();
    expect(alertOf({ shown: true, alerts: undefined, failed: true }, lisa.agent)).toBeNull();
    expect(alertOf({ shown: true, alerts: [lisa], failed: false }, lisa.agent)).toEqual(lisa);
    expect(alertOf({ shown: true, alerts: [lisa], failed: true }, lisa.agent)).toEqual(lisa);
    expect(alertOf({ shown: true, alerts: [lisa], failed: false }, 'agentrosa01')).toBeNull();
  });
});

describe('the red line under an agent', () => {
  test('a live agent whose model calls fail says so in red, before a channel or the setup', () => {
    const failing = { text: alertWords(lisa, NOW).line, tone: 'danger', dot: 'danger', busy: false, needsYou: true };
    expect(agentLine(facts({ alert: lisa }))).toEqual(failing);
    expect(agentLine(facts({ alert: lisa, trouble: loggedOut, session: session({}) }))).toEqual(failing);
  });

  test('approvals, a stopped session and the box’s own state still come first', () => {
    expect(agentLine(facts({ alert: lisa, waiting: 1, ask: 'send an email' })).text).toBe('Waiting for you: send an email');
    expect(agentLine(facts({ alert: lisa, session: session({ running: false }) })).text).toBe('Not running');
    expect(agentLine(facts({ alert: lisa, status: { ...live, state: 'offline' } })).text).toBe('Offline');
    expect(agentLine(facts({ alert: lisa, status: undefined })).text).toBe('Checking…');
  });

  test('while an admin’s alerts are still unknown the quiet line waits as a placeholder, never as Online', () => {
    expect(agentLine(facts({ alert: undefined }))).toMatchObject({ text: 'Online', pending: true });
    expect(agentLine(facts({ alert: undefined, trouble: loggedOut })).pending).toBe(true);
    expect(agentLine(facts({ alert: undefined, waiting: 1, ask: 'send an email' })).pending).toBeUndefined();
    expect(agentLine(facts({ alert: null })).pending).toBeUndefined();
    expect(remoteLine(0, null, 3, undefined, NOW)).toMatchObject({ text: 'No server · 3 connectors', pending: true });
  });

  test('an agent without a server shows it after its approvals, keeping its plug mark', () => {
    expect(remoteLine(0, null, 3, lisa, NOW)).toEqual({ text: alertWords(lisa, NOW).line, tone: 'danger', dot: null, busy: false, needsYou: true });
    expect(remoteLine(1, 'approve Create page on Notion', 3, lisa, NOW).text).toBe('Waiting for you: approve Create page on Notion');
  });

  test('the agent header links the line to the Gateway page', () => {
    expect(healthFix('live', session({}), 'lisa', { trouble: loggedOut, alert: lisa })).toEqual({ kind: 'model', project: 'lisa' });
    expect(healthFix('live', session({ running: false }), 'lisa', { trouble: null, alert: lisa })).toEqual({ kind: 'claude', project: 'lisa' });
    expect(healthFix('offline', undefined, 'lisa', { trouble: null, alert: lisa })).toBeUndefined();
  });
});
