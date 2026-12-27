import { describe, expect, test } from 'bun:test';
import { toModelSettings, type ModelSettings } from '@metro-labs/client/api/model';
import { ZDR_NOTE, noMatchLine, zdrCaveat, zdrCover, zdrLine, zdrStatus, zdrTip } from '../src/lib/chat-zdr.ts';

const ZDR = 'connRouter1';
const ZDR_TWO = 'connRouter2';
const PLAIN = 'connCodex01';
const CLAUDE = 'connClaude1';
const FLAGGED = 'connClaude2';

const CONNECTIONS = [
  { id: ZDR, provider: 'openrouter', label: 'OpenRouter', zdr: true },
  { id: ZDR_TWO, provider: 'openrouter', label: 'OpenRouter team', zdr: true },
  { id: PLAIN, provider: 'codex', label: 'ChatGPT Pro' },
  { id: CLAUDE, provider: 'anthropic', label: 'Claude team', subscription: true },
  { id: FLAGGED, provider: 'anthropic', label: 'Claude key', zdr: true },
];

interface Setup {
  route: string;
  fallbacks?: string[];
  helpers?: { route: string; fallbacks?: string[] };
}

const step = (connection: string): { connection: string; model: string } => ({ connection, model: `${connection}-model` });

function settingsOf(setup: Setup): ModelSettings {
  const helpers = setup.helpers === undefined ? {} : { helpers: { route: setup.helpers.route, model: 'worker', fallbacks: (setup.helpers.fallbacks ?? []).map(step) } };
  return toModelSettings({ route: setup.route, model: 'main', fallbacks: (setup.fallbacks ?? []).map(step), connections: CONNECTIONS, ...helpers });
}

describe('zero data retention for the chat model', () => {
  test('Default on a ZDR account with nothing else on the route covers everything', () => {
    expect(zdrCover(settingsOf({ route: ZDR }), null)).toEqual({ on: true, gap: 'none' });
    expect(zdrCover(settingsOf({ route: ZDR, fallbacks: [ZDR_TWO], helpers: { route: ZDR_TWO, fallbacks: [ZDR] } }), null)).toEqual({ on: true, gap: 'none' });
  });

  test('a backup or a worker account without ZDR is named, and both together', () => {
    expect(zdrCover(settingsOf({ route: ZDR, fallbacks: [PLAIN] }), null)).toEqual({ on: true, gap: 'both' });
    expect(zdrCover(settingsOf({ route: ZDR, fallbacks: [PLAIN], helpers: { route: ZDR } }), null)).toEqual({ on: true, gap: 'backups' });
    expect(zdrCover(settingsOf({ route: ZDR, helpers: { route: CLAUDE } }), null)).toEqual({ on: true, gap: 'workers' });
    expect(zdrCover(settingsOf({ route: ZDR, helpers: { route: ZDR_TWO, fallbacks: [PLAIN] } }), null)).toEqual({ on: true, gap: 'workers' });
    expect(zdrCover(settingsOf({ route: ZDR, fallbacks: [CLAUDE], helpers: { route: PLAIN } }), null)).toEqual({ on: true, gap: 'both' });
  });

  test("a pick on a ZDR account is backed by the route's own chain, and the workers run the pick unless the route has worker models", () => {
    const pick = { connection: ZDR, model: 'anthropic/claude-opus-5' };
    expect(zdrCover(settingsOf({ route: PLAIN, helpers: { route: ZDR_TWO } }), pick)).toEqual({ on: true, gap: 'backups' });
    expect(zdrCover(settingsOf({ route: PLAIN }), pick)).toEqual({ on: true, gap: 'backups' });
    expect(zdrCover(settingsOf({ route: PLAIN, helpers: { route: CLAUDE } }), pick)).toEqual({ on: true, gap: 'both' });
    expect(zdrCover(settingsOf({ route: ZDR_TWO }), pick)).toEqual({ on: true, gap: 'none' });
    expect(zdrCover(settingsOf({ route: ZDR_TWO, helpers: { route: ZDR } }), pick)).toEqual({ on: true, gap: 'none' });
    expect(zdrCover(settingsOf({ route: ZDR_TWO, fallbacks: [PLAIN], helpers: { route: ZDR } }), pick)).toEqual({ on: true, gap: 'backups' });
  });

  test('a pick or a route on an account without ZDR is off, and an account the box does not list is never covered', () => {
    expect(zdrCover(settingsOf({ route: ZDR }), { connection: PLAIN, model: 'gpt-6.3' })).toEqual({ on: false });
    expect(zdrCover(settingsOf({ route: PLAIN }), null)).toEqual({ on: false });
    expect(zdrCover(settingsOf({ route: 'connNowhere' }), null)).toEqual({ on: false });
    expect(zdrCover(settingsOf({ route: ZDR, fallbacks: ['connNowhere'], helpers: { route: ZDR } }), null)).toEqual({ on: true, gap: 'backups' });
    expect(zdrCover(undefined, null)).toEqual({ on: false });
    expect(zdrCover(toModelSettings({ route: '', model: '', connections: CONNECTIONS }), null)).toEqual({ on: false });
  });

  test('the ZDR flag counts only on an OpenRouter account, the one provider the gateway sends it to', () => {
    expect(zdrCover(settingsOf({ route: FLAGGED }), null)).toEqual({ on: false });
    expect(zdrCover(settingsOf({ route: ZDR }), { connection: FLAGGED, model: 'claude-opus-5' })).toEqual({ on: false });
    expect(zdrCover(settingsOf({ route: ZDR, fallbacks: [FLAGGED], helpers: { route: ZDR } }), null)).toEqual({ on: true, gap: 'backups' });
  });

  test('the words say what is covered and never more', () => {
    expect(zdrCaveat({ on: true, gap: 'none' })).toBeNull();
    expect(zdrCaveat({ on: true, gap: 'backups' })).toBe('It does not cover the backup models.');
    expect(zdrCaveat({ on: true, gap: 'workers' })).toBe('It does not cover the workers.');
    expect(zdrCaveat({ on: true, gap: 'both' })).toBe('It does not cover the backup models or the workers.');
    expect(zdrCaveat({ on: false })).toBeNull();
    expect(zdrStatus('chat')).toBe("Zero data retention (ZDR) is on for this chat's model.");
    expect(zdrStatus('new')).toBe("Zero data retention (ZDR) is on for the new chat's model.");
    expect(zdrTip({ on: true, gap: 'none' })).toBe(ZDR_NOTE);
    expect(zdrTip({ on: true, gap: 'workers' })).toBe('Zero data retention: the provider keeps no copy of prompts or answers. It does not cover the workers.');
    expect(zdrTip({ on: false })).toBe(ZDR_NOTE);
  });

  test("the menu's ZDR line names the chat with the same caveat as the tip, and says nothing when ZDR is off or covers everything", () => {
    expect(zdrLine('chat', { on: true, gap: 'workers' })).toBe("Zero data retention (ZDR) is on for this chat's model. It does not cover the workers.");
    expect(zdrLine('new', { on: true, gap: 'both' })).toBe("Zero data retention (ZDR) is on for the new chat's model. It does not cover the backup models or the workers.");
    expect(zdrLine('chat', { on: true, gap: 'none' })).toBeNull();
    expect(zdrLine('chat', { on: false })).toBeNull();
  });

  test('a search with no result says whether it looked only at ZDR accounts', () => {
    expect(noMatchLine(false)).toBe('No model matches your search.');
    expect(noMatchLine(true)).toBe('No ZDR model matches your search.');
  });
});
