import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRunner, prepareRunner } from '../src/agent.js';
import { daemonUrl, runnerLaunch, runnerPlaces, runnerServiceEnv, runnerSettings } from '../src/runner.js';

const KEY = `mrk_${'a'.repeat(43)}`;
const CLAUDE = { name: '@anthropic-ai/claude-agent-sdk-linux-arm64', binary: 'claude' };
let root = '';
let bun = '';
let calls = '';

function stage(version: string): string {
  const sources = join(root, `sources-${version}`);
  mkdirSync(join(sources, 'src'), { recursive: true });
  writeFileSync(join(sources, 'src', 'main.ts'), `export const v = '${version}';\n`);
  mkdirSync(join(sources, 'node_modules', '@metro-labs', 'core'), { recursive: true });
  writeFileSync(join(sources, 'node_modules', '@metro-labs', 'core', 'package.json'), '{}');
  writeFileSync(join(sources, 'runner.json'), JSON.stringify({ version, dependencies: { '@anthropic-ai/claude-agent-sdk': '0.3.290' } }));
  return sources;
}

function env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { PATH: '/usr/bin:/bin', HOME: join(root, 'home-runner'), METRO_RUNNER_KEY_FILE: join(root, 'key'), METRO_RUNNER_DAEMON: 'http://10.0.0.2:8420', METRO_AGENT_HOME: '/home/agent', ...extra };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'metro-cli-runner-'));
  bun = join(root, 'bun');
  calls = join(root, 'calls.log');
  writeFileSync(bun, `#!/bin/sh\necho "$PWD $*" >> ${calls}\nmkdir -p node_modules/${CLAUDE.name}\nprintf '#!/bin/sh\\nexit 0\\n' > node_modules/${CLAUDE.name}/claude\nchmod +x node_modules/${CLAUDE.name}/claude\n`);
  chmodSync(bun, 0o755);
  writeFileSync(join(root, 'key'), `${KEY}\n`);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('metro runner', () => {
  test('uses the runner store METRO_RUNNER_STORE names, as metro agent --prepare made it, and installs nothing', () => {
    const sources = stage('1');
    const store = join(root, 'opt', 'sdk-runner');
    prepareRunner({ sources, store, bun, log: () => undefined, claude: CLAUDE });
    const before = readFileSync(calls, 'utf8');
    const launch = runnerLaunch(env({ METRO_RUNNER_STORE: store }), { sources, claude: CLAUDE }, '/usr/bin/bun');
    expect(launch.command).toBe('/usr/bin/bun');
    expect(launch.args).toEqual([join(store, 'src', 'runner-main.ts')]);
    expect(launch.env.METRO_RUNNER_CLAUDE).toBe(join(store, 'node_modules', '@anthropic-ai', 'claude-agent-sdk-linux-arm64', 'claude'));
    expect(readFileSync(calls, 'utf8')).toBe(before);
  });

  test('refuses a store that is not prepared for this version, and never installs one', () => {
    const store = join(root, 'empty-store');
    expect(() => runnerLaunch(env({ METRO_RUNNER_STORE: store }), { sources: stage('1'), claude: CLAUDE })).toThrow(`the runner store at ${store} is not prepared`);
    const prepared = join(root, 'old-store');
    prepareRunner({ sources: stage('1'), store: prepared, bun, log: () => undefined, claude: CLAUDE });
    expect(() => loadRunner({ sources: stage('2'), store: prepared, claude: CLAUDE })).toThrow('not prepared for this version');
    expect(readFileSync(calls, 'utf8').trim().split('\n')).toHaveLength(1);
    expect(existsSync(join(store, 'package.json'))).toBe(false);
  });

  test('reads the runner key from its file, the daemon address and the agent home, and refuses anything else', () => {
    expect(runnerPlaces(env())).toEqual({ key: KEY, daemon: 'http://10.0.0.2:8420', agentHome: '/home/agent', home: join(root, 'home-runner') });
    expect(runnerPlaces({ ...env(), METRO_AGENT_HOME: '' }).agentHome).toBe('/home/agent');
    expect(() => runnerPlaces(env({ METRO_RUNNER_KEY_FILE: join(root, 'none') }))).toThrow('needs the runner key');
    writeFileSync(join(root, 'bad'), 'mk_agent_key');
    expect(() => runnerPlaces(env({ METRO_RUNNER_KEY_FILE: join(root, 'bad') }))).toThrow('is not a runner key');
    expect(() => runnerPlaces(env({ METRO_AGENT_HOME: 'agent' }))).toThrow('absolute');
    expect(daemonUrl('http://10.0.0.2:8420/')).toBe('http://10.0.0.2:8420');
    for (const bad of ['', 'ftp://10.0.0.2', 'http://10.0.0.2:8420/mcp', 'http://u:p@10.0.0.2', 'http://10.0.0.2?x=1']) expect(() => daemonUrl(bad)).toThrow('METRO_RUNNER_DAEMON');
  });

  test("points every chat process at the daemon with the runner key, asks for the computer and keeps the runner's own login out", () => {
    const places = runnerPlaces(env());
    const made = runnerServiceEnv({ PATH: '/usr/bin', ANTHROPIC_API_KEY: 'sk-own', ANTHROPIC_MODEL: 'x' }, places, '/opt/claude');
    expect(made).toMatchObject({
      ANTHROPIC_BASE_URL: 'http://10.0.0.2:8420/gateway',
      ANTHROPIC_CUSTOM_HEADERS: `x-metro-key: ${KEY}`,
      ANTHROPIC_AUTH_TOKEN: KEY,
      METRO_RUNNER_MCP_URL: 'http://10.0.0.2:8420/mcp',
      METRO_AGENT_KEY: KEY,
      METRO_RUNNER_CLAUDE: '/opt/claude',
      METRO_RUNNER_COMPUTER: 'base',
      METRO_AGENT_HOME: '/home/agent',
      ENABLE_TOOL_SEARCH: 'true',
      DISABLE_AUTOUPDATER: '1',
    });
    expect(made).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(made).not.toHaveProperty('ANTHROPIC_MODEL');
  });

  test("writes Metro's hooks and privacy settings into the runner's Claude settings", () => {
    const sources = stage('1');
    const store = join(root, 'store');
    prepareRunner({ sources, store, bun, log: () => undefined, claude: CLAUDE });
    runnerLaunch(env({ METRO_RUNNER_STORE: store }), { sources, claude: CLAUDE });
    const written = JSON.parse(readFileSync(join(root, 'home-runner', '.claude', 'settings.json'), 'utf8')) as Record<string, unknown>;
    expect(written).toEqual(runnerSettings());
    expect(JSON.stringify(written)).toContain('guard.mjs');
    expect(written).toMatchObject({ env: { DISABLE_TELEMETRY: '1' }, cleanupPeriodDays: 36500 });
    expect(() => runnerSettings('/opt/"x')).toThrow('hook command');
  });
});
