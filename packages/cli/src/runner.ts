import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRunner, RULES_FILE, runnerStore, type RunnerLoad } from './agent.js';
import { cacheTtlEnv, compactWindowEnv, descriptionLengthEnv, keepInSession, NO_UPDATES, rmPromptEnv, shortPromptEnv, toolSearchEnv } from './claude-env.js';
import { findBun } from './runtime.js';

export const RUNNER_KEY_PATH = '/etc/metro-runner/key';
const RUNNER_ENTRY = 'runner-main.ts';
const KEY_RE = /^mrk_[A-Za-z0-9_-]{43}$/;
const UNSAFE_PATH = /["$`\\\n]/;
const HOOKS_DIR = join(dirname(dirname(fileURLToPath(import.meta.url))), 'hooks');
const PRIVACY_ENV = { DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_GB_DISK_CACHE_WHEN_TELEMETRY_OFF: '1' };
const KEEP_SESSIONS_DAYS = 36500;
const OWN_PROVIDER = ['ANTHROPIC_API_KEY', 'ANTHROPIC_MODEL', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX'];
const FORWARDED = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const;

export interface RunnerPlaces {
  key: string;
  daemon: string;
  agentHome: string;
  home: string;
}

const given = (value: string | undefined): string => value?.trim() ?? '';

function readKey(file: string): string {
  let text = '';
  try {
    text = readFileSync(file, 'utf8').trim();
  } catch {
    throw new Error(`metro runner needs the runner key at ${file}, and there is none`);
  }
  if (!KEY_RE.test(text)) throw new Error(`the runner key at ${file} is not a runner key`);
  return text;
}

export function daemonUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('METRO_RUNNER_DAEMON must be the address of the agent\'s daemon, like http://10.0.0.2:8420');
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '' || url.pathname !== '/')
    throw new Error('METRO_RUNNER_DAEMON must be a plain http or https address with no path, like http://10.0.0.2:8420');
  return url.origin;
}

export function runnerPlaces(env: NodeJS.ProcessEnv = process.env): RunnerPlaces {
  const agentHome = given(env.METRO_AGENT_HOME) || '/home/agent';
  if (!isAbsolute(agentHome)) throw new Error('METRO_AGENT_HOME must be an absolute path');
  return {
    key: readKey(given(env.METRO_RUNNER_KEY_FILE) || RUNNER_KEY_PATH),
    daemon: daemonUrl(given(env.METRO_RUNNER_DAEMON)),
    agentHome,
    home: given(env.HOME) || homedir(),
  };
}

export function runnerServiceEnv(base: NodeJS.ProcessEnv, places: RunnerPlaces, claude: string): NodeJS.ProcessEnv {
  const clean = Object.fromEntries(Object.entries(base).filter(([name]) => !OWN_PROVIDER.includes(name)));
  const gateway = {
    ...clean,
    ANTHROPIC_BASE_URL: `${places.daemon}/gateway`,
    ANTHROPIC_CUSTOM_HEADERS: `x-metro-key: ${places.key}`,
    ANTHROPIC_AUTH_TOKEN: places.key,
    CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: '1',
    CLAUDE_CODE_GATEWAY_HINT_HEADERS: '1',
  };
  return {
    ...keepInSession(shortPromptEnv(descriptionLengthEnv(compactWindowEnv(rmPromptEnv(cacheTtlEnv(toolSearchEnv(gateway))))))),
    ...NO_UPDATES,
    HOME: places.home,
    METRO_RUNNER_MCP_URL: `${places.daemon}/mcp`,
    METRO_AGENT_KEY: places.key,
    METRO_RUNNER_CLAUDE: claude,
    METRO_RUNNER_RULES_FILE: RULES_FILE,
    METRO_RUNNER_COMPUTER: 'base',
    METRO_AGENT_HOME: places.agentHome,
  };
}

export function runnerSettings(hooks: string = HOOKS_DIR): Record<string, unknown> {
  if (UNSAFE_PATH.test(hooks)) throw new Error(`the hooks folder ${hooks} has a character a hook command cannot hold`);
  const command = (file: string): string => `node "${join(hooks, file)}"`;
  return {
    hooks: {
      PreToolUse: [{ hooks: [{ type: 'command', command: command('guard.mjs'), statusMessage: 'Checking the orchestrator boundary' }] }],
      SessionStart: [{ hooks: [{ type: 'command', command: command('session-start.mjs') }] }],
    },
    env: PRIVACY_ENV,
    cleanupPeriodDays: KEEP_SESSIONS_DAYS,
  };
}

export interface RunnerLaunch {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
}

export function runnerLaunch(env: NodeJS.ProcessEnv = process.env, load: RunnerLoad = {}, bun = 'bun'): RunnerLaunch {
  const places = runnerPlaces(env);
  const runner = loadRunner({ ...load, store: load.store ?? runnerStore(env) });
  const claudeDir = join(places.home, '.claude');
  mkdirSync(claudeDir, { recursive: true });
  writeFileSync(join(claudeDir, 'settings.json'), `${JSON.stringify(runnerSettings(), null, 2)}\n`);
  return { command: bun, args: [join(dirname(runner.entry), RUNNER_ENTRY)], env: runnerServiceEnv(env, places, runner.claude) };
}

function runForwarding({ command, args, env }: RunnerLaunch): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'inherit', 'inherit'], env, cwd: env.HOME });
    const forward = (signal: NodeJS.Signals): void => {
      child.kill(signal);
    };
    for (const signal of FORWARDED) process.on(signal, forward);
    const done = (): void => {
      for (const signal of FORWARDED) process.off(signal, forward);
    };
    child.on('error', (err) => {
      done();
      reject(err);
    });
    child.on('exit', (code) => {
      done();
      resolve(code ?? 1);
    });
  });
}

export async function runnerService(args: string[] = []): Promise<number> {
  if (args.length > 0) throw new Error('metro runner takes no arguments: it reads the runner key, METRO_RUNNER_DAEMON and METRO_AGENT_HOME');
  process.stderr.write('metro runner: chat processes for this agent run here, and reach its daemon with the runner key\n');
  return runForwarding(runnerLaunch(process.env, {}, findBun()));
}
