import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleClaudeRequest } from '../src/claude/api.js';
import { claudeSetupStatus, ensureClaudeSetup, placeFile, PRIVACY_ENV, KEEP_SESSIONS_DAYS, setPrivacy, type SetupDeps } from '../src/claude/setup.js';
import { auth } from './identity-helper.ts';

const OWNER = '0xef8305e140ac520225daf050e2f71d5fbcc543e7';
const CLI = join(import.meta.dir, '..', '..', '..', 'packages', 'cli');
const SKILLS = join(CLI, 'skills');
const METRO_HOOKS = {
  PreToolUse: [{ hooks: [{ type: 'command', command: `node "${join(CLI, 'hooks', 'guard.mjs')}"`, statusMessage: 'Checking the orchestrator boundary' }] }],
  SessionStart: [{ hooks: [{ type: 'command', command: `node "${join(CLI, 'hooks', 'session-start.mjs')}"` }] }],
};
const SHIPPED_BEFORE = readFileSync(join(import.meta.dir, 'metro-orchestrator-shipped.md'), 'utf8');

let dir = '';
const deps = (): SetupDeps => ({ dir: join(dir, 'claude'), agents: join(dir, 'agents'), cli: CLI });
const skill = (name: string): string => join(dir, 'claude', 'skills', name, 'SKILL.md');
const placeSkill = (name: string, text: string): void => {
  mkdirSync(join(dir, 'claude', 'skills', name), { recursive: true });
  writeFileSync(skill(name), text);
};
const settings = (): Record<string, unknown> => JSON.parse(readFileSync(join(dir, 'claude', 'settings.json'), 'utf8')) as Record<string, unknown>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-claude-setup-'));
  mkdirSync(join(dir, 'claude'));
  mkdirSync(join(dir, 'agents'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('a metro skill a box still holds from an earlier release', () => {
  for (const shipped of ['metro-skill-shipped-79fafa18.md', 'metro-skill-shipped-812097cb.md']) {
    test(`is replaced by the current rules (${shipped})`, () => {
      ensureClaudeSetup(deps());
      placeSkill('metro', readFileSync(join(import.meta.dir, shipped), 'utf8'));
      expect(ensureClaudeSetup(deps()).skill).toBe('updated');
      expect(readFileSync(skill('metro'), 'utf8')).toBe(readFileSync(join(SKILLS, 'METRO.md'), 'utf8'));
      placeSkill('stage', readFileSync(join(import.meta.dir, shipped), 'utf8'));
      expect(ensureClaudeSetup(deps()).stage).toBe('present');
    });
  }
});

describe('the Claude Code setup a metro box gets', () => {
  test('writes the worker agent, the metro, stage and memory skills, the privacy settings and metro hooks once, and leaves them alone after', () => {
    const first = ensureClaudeSetup(deps());
    expect(first).toEqual({ privacy: true, guard: true, worker: 'written', skill: 'written', stage: 'written', memory: 'written', settings: 'written' });
    expect(readFileSync(join(dir, 'claude', 'agents', 'worker.md'), 'utf8')).toContain('name: worker');
    expect(readFileSync(skill('metro'), 'utf8')).toBe(readFileSync(join(SKILLS, 'METRO.md'), 'utf8'));
    expect(readFileSync(skill('metro'), 'utf8')).toContain('name: metro\n');
    expect(readFileSync(skill('stage'), 'utf8')).toBe(readFileSync(join(SKILLS, 'STAGE.md'), 'utf8'));
    expect(readFileSync(skill('stage'), 'utf8')).toContain('name: stage\n');
    expect(readFileSync(skill('memory'), 'utf8')).toBe(readFileSync(join(SKILLS, 'MEMORY.md'), 'utf8'));
    expect(readFileSync(skill('memory'), 'utf8')).toContain('name: memory\n');
    expect(settings()).toEqual({ env: PRIVACY_ENV, cleanupPeriodDays: KEEP_SESSIONS_DAYS, hooks: METRO_HOOKS });
    writeFileSync(skill('metro'), 'edited by hand');
    writeFileSync(skill('stage'), 'stage edited by hand');
    writeFileSync(skill('memory'), 'memory edited by hand');
    expect(ensureClaudeSetup(deps())).toEqual({ privacy: true, guard: true, worker: 'present', skill: 'present', stage: 'present', memory: 'present', settings: 'unchanged' });
    expect(readFileSync(skill('metro'), 'utf8')).toBe('edited by hand');
    expect(readFileSync(skill('stage'), 'utf8')).toBe('stage edited by hand');
    expect(readFileSync(skill('memory'), 'utf8')).toBe('memory edited by hand');
  });

  test('the old metro-orchestrator skill becomes metro: a copy metro shipped gets the new rules, an edited one keeps its edits', () => {
    placeSkill('metro-orchestrator', SHIPPED_BEFORE);
    expect(ensureClaudeSetup(deps())).toMatchObject({ skill: 'updated', stage: 'written' });
    expect(readFileSync(skill('metro'), 'utf8')).toBe(readFileSync(join(SKILLS, 'METRO.md'), 'utf8'));
    expect(existsSync(join(dir, 'claude', 'skills', 'metro-orchestrator'))).toBe(false);
    rmSync(join(dir, 'claude', 'skills', 'metro'), { recursive: true });
    placeSkill('metro-orchestrator', '---\nname: metro-orchestrator\ndescription: mine\n---\nAnswer in French.\n');
    expect(ensureClaudeSetup(deps()).skill).toBe('present');
    expect(readFileSync(skill('metro'), 'utf8')).toBe('---\nname: metro\ndescription: mine\n---\nAnswer in French.\n');
    expect(existsSync(join(dir, 'claude', 'skills', 'metro-orchestrator'))).toBe(false);
  });

  test('beside an existing metro skill, an old copy metro shipped is removed and an edited one is left alone', () => {
    placeSkill('metro', 'my metro rules');
    placeSkill('metro-orchestrator', SHIPPED_BEFORE);
    ensureClaudeSetup(deps());
    expect(existsSync(join(dir, 'claude', 'skills', 'metro-orchestrator'))).toBe(false);
    expect(readFileSync(skill('metro'), 'utf8')).toBe('my metro rules');
    placeSkill('metro-orchestrator', 'my old rules');
    ensureClaudeSetup(deps());
    expect(readFileSync(skill('metro-orchestrator'), 'utf8')).toBe('my old rules');
    expect(readFileSync(skill('metro'), 'utf8')).toBe('my metro rules');
  });

  test('a copy metro itself wrote is refreshed when the rules move on, and a copy someone edited never is', () => {
    const path = join(dir, 'claude', 'rules.md');
    const older = 'the rules metro shipped last time\n';
    const prior = new Set([createHash('sha256').update(older).digest('hex')]);
    expect(placeFile(path, older, prior)).toBe('written');
    expect(placeFile(path, older, prior)).toBe('present');
    expect(placeFile(path, 'the rules metro ships now\n', prior)).toBe('updated');
    expect(readFileSync(path, 'utf8')).toBe('the rules metro ships now\n');
    writeFileSync(path, 'what the person wrote instead\n');
    expect(placeFile(path, 'the rules metro ships now\n', prior)).toBe('present');
    expect(readFileSync(path, 'utf8')).toBe('what the person wrote instead\n');
  });

  test('merges into settings the user already has, keeps their retention, and never touches a broken file', () => {
    writeFileSync(join(dir, 'claude', 'settings.json'), JSON.stringify({ env: { MY_VAR: 'x' }, cleanupPeriodDays: 30, hooks: { PreToolUse: [] } }));
    expect(ensureClaudeSetup(deps()).settings).toBe('written');
    expect(settings()).toEqual({ env: { MY_VAR: 'x', ...PRIVACY_ENV }, cleanupPeriodDays: 30, hooks: METRO_HOOKS });
    writeFileSync(join(dir, 'claude', 'settings.json'), '{broken');
    expect(ensureClaudeSetup(deps()).settings).toBe('unreadable');
    expect(readFileSync(join(dir, 'claude', 'settings.json'), 'utf8')).toBe('{broken');
  });

  test('privacy off removes exactly the four variables and keeps everything else', () => {
    ensureClaudeSetup(deps());
    writeFileSync(join(dir, 'claude', 'settings.json'), JSON.stringify({ env: { ...PRIVACY_ENV, MY_VAR: 'x' }, cleanupPeriodDays: 30 }));
    setPrivacy(false, join(dir, 'agents'));
    expect(ensureClaudeSetup(deps())).toMatchObject({ privacy: false, settings: 'written' });
    expect(settings()).toEqual({ env: { MY_VAR: 'x' }, cleanupPeriodDays: 30, hooks: METRO_HOOKS });
    expect(claudeSetupStatus(deps())).toEqual({
      privacy: false,
      permissionMode: 'auto',
      systemPrompt: '',
      liveEvents: true,
      memoryRoutine: true,
      memoryJob: expect.any(Object),
      guard: true,
      worker: true,
      skill: true,
      stage: true,
      memory: true,
      memoryHeld: false,
      privacyApplied: false,
      retentionDays: 30,
    });
  });

  test('missing skill and hook sources are reported, not thrown', () => {
    const report = ensureClaudeSetup({ ...deps(), cli: join(dir, 'nowhere') });
    expect(report).toMatchObject({ guard: false, skill: 'missing', stage: 'missing', memory: 'missing' });
    expect(existsSync(join(dir, 'claude', 'skills'))).toBe(false);
    expect(settings()).toEqual({ env: PRIVACY_ENV, cleanupPeriodDays: KEEP_SESSIONS_DAYS });
  });
});

describe('the sessions Claude Code keeps', () => {
  const write = (value: Record<string, unknown>): void => {
    writeFileSync(join(dir, 'claude', 'settings.json'), JSON.stringify(value));
  };
  const days = (): unknown => settings().cleanupPeriodDays;

  test('a file with no retention gets 36500 days', () => {
    expect(KEEP_SESSIONS_DAYS).toBe(36500);
    write({ env: { MY_VAR: 'x' } });
    expect(ensureClaudeSetup(deps()).settings).toBe('written');
    expect(days()).toBe(36500);
    expect(claudeSetupStatus(deps()).retentionDays).toBe(36500);
  });

  test('the 7 days metro wrote before become 36500, and the rest of the file stays', () => {
    write({ env: { ...PRIVACY_ENV, MY_VAR: 'x' }, cleanupPeriodDays: 7, model: 'opus' });
    expect(ensureClaudeSetup(deps()).settings).toBe('written');
    expect(settings()).toEqual({ env: { ...PRIVACY_ENV, MY_VAR: 'x' }, cleanupPeriodDays: 36500, model: 'opus', hooks: METRO_HOOKS });
  });

  test('a number of days the owner chose is kept', () => {
    for (const chosen of [30, 1, 36500, 50000]) {
      write({ cleanupPeriodDays: chosen });
      ensureClaudeSetup(deps());
      expect(days()).toBe(chosen);
    }
  });

  test('a value Claude Code refuses becomes 36500', () => {
    for (const refused of [0, -3, 2.5, '30', null]) {
      write({ cleanupPeriodDays: refused });
      ensureClaudeSetup(deps());
      expect(days()).toBe(36500);
    }
  });

  test('privacy off still writes the retention, and replaces the old 7', () => {
    setPrivacy(false, join(dir, 'agents'));
    expect(ensureClaudeSetup(deps())).toMatchObject({ privacy: false, settings: 'written' });
    expect(settings()).toEqual({ cleanupPeriodDays: 36500, hooks: METRO_HOOKS });
    write({ env: { ...PRIVACY_ENV, MY_VAR: 'x' }, cleanupPeriodDays: 7 });
    ensureClaudeSetup(deps());
    expect(settings()).toEqual({ env: { MY_VAR: 'x' }, cleanupPeriodDays: 36500, hooks: METRO_HOOKS });
    expect(claudeSetupStatus(deps()).retentionDays).toBe(36500);
  });

  test('a file that already keeps sessions is not written again, privacy on or off', () => {
    const path = join(dir, 'claude', 'settings.json');
    for (const privacy of [true, false]) {
      setPrivacy(privacy, join(dir, 'agents'));
      ensureClaudeSetup(deps());
      const text = readFileSync(path, 'utf8');
      expect(ensureClaudeSetup(deps()).settings).toBe('unchanged');
      expect(readFileSync(path, 'utf8')).toBe(text);
    }
  });
});

describe('the setup over the API', () => {
  let server: Server;
  let base = '';

  beforeEach(async () => {
    server = createServer((req, res) => {
      const ok = handleClaudeRequest(req, res, {
        setup: deps(),
        session: { tmux: join(dir, 'no-tmux-here'), home: join(dir, 'home'), agents: join(dir, 'agents') },
      });
      if (!ok) res.writeHead(404).end();
    });
    await new Promise<void>((done) => {
      server.listen(0, '127.0.0.1', done);
    });
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });

  afterEach(() => {
    server.close();
  });

  const call = async (method: string, body?: unknown, authorization?: string): Promise<Response> =>
    fetch(`${base}/api/claude/setup`, {
      method,
      headers: { authorization: authorization ?? (await auth(OWNER)), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  test('the owner reads the status and flips privacy, which rewrites the settings at once', async () => {
    expect((await (await call('GET')).json()) as unknown).toMatchObject({ privacy: true, worker: false, skill: false, stage: false, privacyApplied: false });
    const off = (await (await call('POST', { privacy: false })).json()) as { privacy: boolean; worker: boolean; skill: boolean; stage: boolean; privacyApplied: boolean; retentionDays: number };
    expect(off).toMatchObject({ privacy: false, worker: true, skill: true, stage: true, privacyApplied: false, retentionDays: KEEP_SESSIONS_DAYS });
    const on = (await (await call('POST', { privacy: true })).json()) as { privacyApplied: boolean; retentionDays: number };
    expect(on).toMatchObject({ privacyApplied: true, retentionDays: KEEP_SESSIONS_DAYS });
    expect((await call('POST', { privacy: 'yes' })).status).toBe(400);
  });
});

describe('the model allowlist metro used to write into settings.json', () => {
  test('is removed once when metro wrote it, and an allowlist the user wrote is left alone', () => {
    writeFileSync(join(dir, 'agents', 'claude-setup.json'), JSON.stringify({ modelsByMetro: true }));
    writeFileSync(join(dir, 'claude', 'settings.json'), JSON.stringify({ env: { MY_VAR: 'x' }, availableModels: ['openrouter:anthropic/claude-sonnet-5'], enforceAvailableModels: true }));
    ensureClaudeSetup(deps());
    expect(settings()).toEqual({ env: { MY_VAR: 'x', ...PRIVACY_ENV }, cleanupPeriodDays: KEEP_SESSIONS_DAYS, hooks: METRO_HOOKS });
    expect(JSON.parse(readFileSync(join(dir, 'agents', 'claude-setup.json'), 'utf8'))).toEqual({ modelsByMetro: false });
    writeFileSync(join(dir, 'claude', 'settings.json'), JSON.stringify({ availableModels: ['claude-opus-5'] }));
    ensureClaudeSetup(deps());
    expect(settings()).toMatchObject({ availableModels: ['claude-opus-5'] });
  });
});

describe('the permission mode of the session', () => {
  let server: Server;
  let base = '';
  beforeEach(async () => {
    server = createServer((req, res) => {
      const ok = handleClaudeRequest(req, res, { setup: deps(), session: { tmux: join(dir, 'no-tmux-here'), home: join(dir, 'home'), agents: join(dir, 'agents') } });
      if (!ok) res.writeHead(404).end();
    });
    await new Promise<void>((done) => {
      server.listen(0, '127.0.0.1', done);
    });
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });
  afterEach(() => {
    server.close();
  });
  const call = async (method: string, body?: unknown, authorization?: string): Promise<Response> =>
    fetch(`${base}/api/claude/setup`, {
      method,
      headers: { authorization: authorization ?? (await auth(OWNER)), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  test('is auto until flipped, keeps the other setup state, and is refused when not a mode', async () => {
    const before = (await (await call('GET')).json()) as { permissionMode: string };
    expect(before.permissionMode).toBe('auto');
    const flipped = (await (await call('POST', { permissionMode: 'bypass' })).json()) as { permissionMode: string; privacy: boolean };
    expect(flipped).toMatchObject({ permissionMode: 'bypass', privacy: true });
    await call('POST', { privacy: false });
    const both = (await (await call('GET')).json()) as { permissionMode: string; privacy: boolean };
    expect(both).toMatchObject({ permissionMode: 'bypass', privacy: false });
    expect((await call('POST', { permissionMode: 'sometimes' })).status).toBe(400);
    expect((await call('POST', {})).status).toBe(400);
  });

  test('an old runner field in the setup file is not answered, and a runner or operator switch is not a change', async () => {
    writeFileSync(join(dir, 'agents', 'claude-setup.json'), JSON.stringify({ runner: 'cli', sdkOnLogin: true }));
    const status = (await (await call('GET')).json()) as Record<string, unknown>;
    for (const field of ['runner', 'runnerAllowed', 'sdkOnLogin']) expect(status).not.toHaveProperty(field);
    expect((await call('POST', { runner: 'sdk' })).status).toBe(400);
    expect((await call('POST', { sdkOnLogin: true })).status).toBe(400);
  });

  test('a system prompt is kept as a file the CLI appends, empty removes it, and a non-text or huge one is refused', async () => {
    const before = (await (await call('GET')).json()) as { systemPrompt: string };
    expect(before.systemPrompt).toBe('');
    const set = (await (await call('POST', { systemPrompt: '  You are Lisa, the ops agent.\nBe brief.  ' })).json()) as { systemPrompt: string };
    expect(set.systemPrompt).toBe('You are Lisa, the ops agent.\nBe brief.');
    expect(readFileSync(join(dir, 'agents', 'system-prompt.md'), 'utf8')).toBe('You are Lisa, the ops agent.\nBe brief.\n');
    const cleared = (await (await call('POST', { systemPrompt: '' })).json()) as { systemPrompt: string };
    expect(cleared.systemPrompt).toBe('');
    expect(existsSync(join(dir, 'agents', 'system-prompt.md'))).toBe(false);
    expect((await call('POST', { systemPrompt: 7 })).status).toBe(400);
    expect((await call('POST', { systemPrompt: 'x'.repeat(64 * 1024 + 1) })).status).toBe(400);
  });
});

describe('live messages to the session', () => {
  let server: Server;
  let base = '';
  let told: boolean[] = [];
  beforeEach(async () => {
    told = [];
    server = createServer((req, res) => {
      const ok = handleClaudeRequest(req, res, {
        setup: deps(),
        session: { tmux: join(dir, 'no-tmux-here'), home: join(dir, 'home'), agents: join(dir, 'agents') },
        liveEvents: (on) => {
          told.push(on);
        },
      });
      if (!ok) res.writeHead(404).end();
    });
    await new Promise<void>((done) => {
      server.listen(0, '127.0.0.1', done);
    });
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });
  afterEach(() => {
    server.close();
  });
  const call = async (method: string, body?: unknown, authorization?: string): Promise<Response> =>
    fetch(`${base}/api/claude/setup`, {
      method,
      headers: { authorization: authorization ?? (await auth(OWNER)), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const state = (): Record<string, unknown> => JSON.parse(readFileSync(join(dir, 'agents', 'claude-setup.json'), 'utf8')) as Record<string, unknown>;

  test('are on until switched off, the switch is kept with the setup and reaches the daemon at once, and a non-boolean is refused', async () => {
    expect(((await (await call('GET')).json()) as { liveEvents: boolean }).liveEvents).toBe(true);
    const off = (await (await call('POST', { liveEvents: false })).json()) as { liveEvents: boolean; permissionMode: string };
    expect(off).toMatchObject({ liveEvents: false, permissionMode: 'auto' });
    expect(state().liveEvents).toBe(false);
    expect(told).toEqual([false]);
    await call('POST', { permissionMode: 'bypass' });
    expect(((await (await call('GET')).json()) as { liveEvents: boolean }).liveEvents).toBe(false);
    const on = (await (await call('POST', { liveEvents: true })).json()) as { liveEvents: boolean; permissionMode: string };
    expect(on).toMatchObject({ liveEvents: true, permissionMode: 'bypass' });
    expect(told).toEqual([false, true]);
    expect((await call('POST', { liveEvents: 'off' })).status).toBe(400);
    expect(told).toEqual([false, true]);
  });
});

describe('the daily memory routine switch', () => {
  let server: Server;
  let base = '';
  let told: boolean[] = [];
  beforeEach(async () => {
    told = [];
    server = createServer((req, res) => {
      const ok = handleClaudeRequest(req, res, {
        setup: deps(),
        session: { tmux: join(dir, 'no-tmux-here'), home: join(dir, 'home'), agents: join(dir, 'agents') },
        memoryJob: (on) => {
          told.push(on);
        },
      });
      if (!ok) res.writeHead(404).end();
    });
    await new Promise<void>((done) => {
      server.listen(0, '127.0.0.1', done);
    });
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });
  afterEach(() => {
    server.close();
  });
  const call = async (method: string, body?: unknown, authorization?: string): Promise<Response> =>
    fetch(`${base}/api/claude/setup`, {
      method,
      headers: { authorization: authorization ?? (await auth(OWNER)), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const state = (): Record<string, unknown> => JSON.parse(readFileSync(join(dir, 'agents', 'claude-setup.json'), 'utf8')) as Record<string, unknown>;

  test('is on until switched off, is kept with the setup, sets the job up again at once, and a non-boolean is refused', async () => {
    expect(((await (await call('GET')).json()) as { memoryRoutine: boolean }).memoryRoutine).toBe(true);
    const off = (await (await call('POST', { memoryRoutine: false })).json()) as { memoryRoutine: boolean; liveEvents: boolean };
    expect(off).toMatchObject({ memoryRoutine: false, liveEvents: true });
    expect(state().memoryRoutine).toBe(false);
    expect(told).toEqual([false]);
    const on = (await (await call('POST', { memoryRoutine: true })).json()) as { memoryRoutine: boolean };
    expect(on.memoryRoutine).toBe(true);
    expect(told).toEqual([false, true]);
    expect((await call('POST', { memoryRoutine: 'off' })).status).toBe(400);
    expect(told).toEqual([false, true]);
  });
});
