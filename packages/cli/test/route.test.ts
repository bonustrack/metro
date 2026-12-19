import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { currentModel, currentRoute, permissionMode, routeModelEnv, routeModels, systemPrompt } from '../src/route.ts';

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-route-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the model route metro tells Claude Code about', () => {
  test('is provider:model of the connection the Gateway page routes to, for a non-Anthropic provider, and nothing otherwise', () => {
    const write = (route: string, connections: unknown[]): void => {
      writeFileSync(join(dir, 'model.json'), JSON.stringify({ version: 2, route, connections }));
    };
    const or = { id: 'c1', provider: 'openrouter', model: 'anthropic/claude-sonnet-5' };
    const sub = { id: 'c2', provider: 'anthropic', model: 'claude-opus-5' };
    expect(currentRoute(dir)).toBeNull();
    write('c1', [sub, or]);
    expect(currentRoute(dir)).toBe('openrouter:anthropic/claude-sonnet-5');
    write('c2', [sub, or]);
    expect(currentRoute(dir)).toBeNull();
    write('c1', [{ ...or, model: '' }]);
    expect(currentRoute(dir)).toBeNull();
    write('gone', [or]);
    expect(currentRoute(dir)).toBeNull();
    writeFileSync(join(dir, 'model.json'), JSON.stringify({ provider: 'openrouter', openrouter: { model: 'x/y' } }));
    expect(currentRoute(dir)).toBeNull();
    writeFileSync(join(dir, 'model.json'), '{broken');
    expect(currentRoute(dir)).toBeNull();
  });

  test('the Agent SDK runner gets the model of every provider, Anthropic included, and nothing when no model is picked', () => {
    const write = (route: string, connections: unknown[]): void => {
      writeFileSync(join(dir, 'model.json'), JSON.stringify({ version: 2, route, connections }));
    };
    expect(currentModel(dir)).toBeNull();
    write('c1', [{ id: 'c1', provider: 'anthropic', model: 'claude-opus-5-5' }]);
    expect(currentModel(dir)).toBe('claude-opus-5-5');
    write('c1', [{ id: 'c1', provider: 'bedrock', model: 'eu.anthropic.claude-sonnet-5-5' }]);
    expect(currentModel(dir)).toBe('bedrock:eu.anthropic.claude-sonnet-5-5');
    write('c1', [{ id: 'c1', provider: 'routeway', model: 'deepseek-v4-flash:free' }]);
    expect(currentModel(dir)).toBe('routeway:deepseek-v4-flash:free');
    write('c1', [{ id: 'c1', provider: 'anthropic', model: '' }]);
    expect(currentModel(dir)).toBeNull();
    write('c1', [{ id: 'c1', provider: 'mars', model: 'x' }]);
    expect(currentModel(dir)).toBeNull();
  });

  test('the runner gets every model of the route the daemon listed, and nothing from an older or broken file', () => {
    expect(routeModels(dir)).toEqual([]);
    writeFileSync(join(dir, 'model.json'), JSON.stringify({ version: 2, route: 'c1', connections: [], models: ['codex:gpt-6.3-astra', '', 7, 'claude-opus-5-5'] }));
    expect(routeModels(dir)).toEqual(['codex:gpt-6.3-astra', 'claude-opus-5-5']);
    writeFileSync(join(dir, 'model.json'), JSON.stringify({ version: 2, route: 'c1', connections: [] }));
    expect(routeModels(dir)).toEqual([]);
    writeFileSync(join(dir, 'model.json'), JSON.stringify({ models: Array.from({ length: 40 }, (_, at) => `m${String(at)}`) }));
    expect(routeModels(dir)).toHaveLength(32);
    writeFileSync(join(dir, 'model.json'), '{broken');
    expect(routeModels(dir)).toEqual([]);
  });

  test('sets ANTHROPIC_MODEL unless the user set one', () => {
    expect(routeModelEnv({ PATH: '/bin' }, 'codex:gpt-5.4')).toEqual({ PATH: '/bin', ANTHROPIC_MODEL: 'codex:gpt-5.4' });
    expect(routeModelEnv({ PATH: '/bin', ANTHROPIC_MODEL: 'mine' }, 'codex:gpt-5.4').ANTHROPIC_MODEL).toBe('mine');
    const env = { PATH: '/bin' };
    expect(routeModelEnv(env, null)).toBe(env);
  });
});

describe('the permission mode the box chose', () => {
  test('is auto unless the setup file says bypass', () => {
    expect(permissionMode(dir)).toBe('auto');
    writeFileSync(join(dir, 'claude-setup.json'), JSON.stringify({ privacy: true, permissionMode: 'bypass' }));
    expect(permissionMode(dir)).toBe('bypass');
    writeFileSync(join(dir, 'claude-setup.json'), JSON.stringify({ permissionMode: 'weird' }));
    expect(permissionMode(dir)).toBe('auto');
  });
});

describe('the system prompt the Harness page saved', () => {
  test('is the trimmed file, and null when the file is missing or blank', () => {
    expect(systemPrompt(dir)).toBeNull();
    writeFileSync(join(dir, 'system-prompt.md'), '  You are Lisa.\n\n');
    expect(systemPrompt(dir)).toBe('You are Lisa.');
    writeFileSync(join(dir, 'system-prompt.md'), '   \n');
    expect(systemPrompt(dir)).toBeNull();
  });
});
