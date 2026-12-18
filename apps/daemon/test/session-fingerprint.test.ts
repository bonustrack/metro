import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadedFingerprint } from '../src/claude/session-fingerprint.js';

const LAUNCH = ['tmux', 'new-session', '-d', '-s', 'metro', 'node', '/cli/dist/cli.js', 'agent'];
const RUNNER = 'runtime/sdk-runner';
const CORE = `${RUNNER}/node_modules/@metro-labs/core`;

const PACKAGE: Record<string, string> = {
  [`${RUNNER}/src/main.ts`]: "import { startAgent } from './app.js';\nimport { log } from '@metro-labs/core/log';\nimport type { ChatTurn } from './chat-main.js';\nimport type { Chat } from '@metro-labs/core/chat';\n",
  [`${RUNNER}/src/app.ts`]: "import {\n  FRONT_RULES,\n} from './rules.js';\nexport const startAgent = FRONT_RULES;\n",
  [`${RUNNER}/src/rules.ts`]: "export const FRONT_RULES = 'Be fast.';\n",
  [`${RUNNER}/src/chat-main.ts`]: "export type ChatTurn = string;\n",
  [`${CORE}/package.json`]: JSON.stringify({ exports: { './log': './src/log.ts', './chat': './src/chat.ts' } }),
  [`${CORE}/src/log.ts`]: 'export const log = console;\n',
  [`${CORE}/src/chat.ts`]: 'export type Chat = string;\n',
  [`${RUNNER}/runner.json`]: JSON.stringify({ version: '0.1.0-beta.1', dependencies: { '@anthropic-ai/claude-agent-sdk': '0.3.287' } }),
  'dist/cli.js': "import { agentSession } from './agent.js';\nimport { serve } from './serve.js';\n",
  'dist/agent.js': "import { headlessEnv } from './claude-env.js';\n",
  'dist/claude-env.js': "export const SHORT_PROMPT = 'CLAUDE_CODE_SIMPLE_SYSTEM_PROMPT';\n",
  'dist/serve.js': 'export const serve = 1;\n',
  'hooks/guard.mjs': 'process.exit(0);\n',
  'skills/METRO.md': '# Metro rules\n',
};

let dir = '';
let cli = '';
let claude = '';

const put = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

const fingerprint = (launch: readonly string[] = LAUNCH, root = cli): string | null => loadedFingerprint({ cli: root, claude, launch });

function changed(path: string, text: string): string | null {
  const before = readFileSync(path, 'utf8');
  writeFileSync(path, text);
  try {
    return fingerprint();
  } finally {
    writeFileSync(path, before);
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-session-fingerprint-'));
  cli = join(dir, 'cli');
  claude = join(dir, 'claude');
  for (const [path, text] of Object.entries(PACKAGE)) put(join(cli, path), text);
  put(join(claude, 'settings.json'), JSON.stringify({ hooks: {}, env: { DISABLE_TELEMETRY: '1' } }));
  put(join(claude, 'agents', 'worker.md'), '---\nname: worker\n---\n');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the fingerprint of what a session loads', () => {
  test('is the same for an update that changes nothing the session runs or reads at start', () => {
    const first = fingerprint();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    cpSync(cli, join(dir, 'moved'), { recursive: true });
    expect(fingerprint(LAUNCH, join(dir, 'moved'))).toBe(first);
    const untouched: [string, string][] = [
      [`${RUNNER}/runner.json`, JSON.stringify({ version: '0.1.0-beta.2', dependencies: { '@anthropic-ai/claude-agent-sdk': '0.3.287' } })],
      [`${RUNNER}/src/chat-main.ts`, 'export type ChatTurn = number;\n'],
      [`${CORE}/src/chat.ts`, 'export type Chat = number;\n'],
      ['dist/serve.js', 'export const serve = 2;\n'],
      ['hooks/guard.mjs', 'process.exit(2);\n'],
    ];
    for (const [path, text] of untouched) expect(changed(join(cli, path), text)).toBe(first);
  });

  test('changes with the runner, its core, the Agent SDK pin, the launch code, the rules, the settings and the launch command', () => {
    const first = fingerprint();
    const touched: [string, string][] = [
      [join(cli, RUNNER, 'src/rules.ts'), "export const FRONT_RULES = 'Be quick.';\n"],
      [join(cli, CORE, 'src/log.ts'), 'export const log = globalThis.console;\n'],
      [join(cli, RUNNER, 'runner.json'), JSON.stringify({ version: '0.1.0-beta.1', dependencies: { '@anthropic-ai/claude-agent-sdk': '0.3.288' } })],
      [join(cli, 'dist/claude-env.js'), "export const SHORT_PROMPT = 'CLAUDE_CODE_OTHER';\n"],
      [join(cli, 'dist/cli.js'), "import { agentSession } from './agent.js';\n"],
      [join(cli, 'skills/METRO.md'), '# Metro rules, new\n'],
      [join(claude, 'settings.json'), JSON.stringify({ hooks: {}, env: {} })],
      [join(claude, 'agents', 'worker.md'), '---\nname: worker\neffort: max\n---\n'],
    ];
    const seen = new Set([first]);
    for (const [path, text] of touched) seen.add(changed(path, text));
    seen.add(fingerprint([...LAUNCH, '--other']));
    expect(seen.size).toBe(touched.length + 2);
    expect(fingerprint()).toBe(first);
  });

  test('is unknown when the runner or the CLI cannot be read', () => {
    for (const path of [`${RUNNER}/src/main.ts`, `${RUNNER}/runner.json`, `${CORE}/package.json`, 'dist/agent.js']) {
      const before = readFileSync(join(cli, path), 'utf8');
      rmSync(join(cli, path));
      expect(fingerprint()).toBeNull();
      writeFileSync(join(cli, path), before);
    }
    expect(fingerprint()).not.toBeNull();
  });
});
