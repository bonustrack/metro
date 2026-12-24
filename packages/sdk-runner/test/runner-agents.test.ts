import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { RunnerAgent } from '@metro-labs/core/runner-agents';
import { agentDefinitions } from '../src/chat-agents.ts';
import { chatOptions } from '../src/chat-turn.ts';
import { runnerConfig } from '../src/config.ts';
import { readAgentFile, writeAgentFile } from '../src/runner-agent-file.ts';
import { setupEnv } from '../src/runner-service.ts';
import { WorkerModels } from '../src/worker-models.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'metro-runner-agents-'));
const METRO_CONFIG = { type: 'sdk', name: 'metro', instance: null as never } as const;
const deny = (): Promise<{ behavior: 'deny'; message: string }> => Promise.resolve({ behavior: 'deny', message: 'no' });
const WORKER: RunnerAgent = { name: 'worker', description: 'Does the work.', prompt: 'You are a worker.', effort: 'xhigh' };
const READER: RunnerAgent = { name: 'reader', description: 'Reads.', prompt: 'Read only.', tools: ['Read', 'Grep', 'Bash'], disallowedTools: ['WebFetch'] };
const env = { METRO_RUNNER_MCP_URL: 'http://10.0.0.2:8420/mcp', METRO_AGENT_KEY: 'mrk_x', HOME: ROOT, METRO_RUNNER_COMPUTER: 'base', METRO_AGENT_HOME: '/home/agent' };

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

describe("the box's agent definitions in a runner chat", () => {
  test("map an agent's machine tools to Metro's computer tools in the runner, and leave them alone on the box", () => {
    const runner = agentDefinitions([WORKER, READER], true);
    expect(runner.worker).toEqual({ description: 'Does the work.', prompt: 'You are a worker.', effort: 'xhigh' });
    expect(runner.reader?.tools).toEqual(['Read', 'mcp__metro__read_file', 'Grep', 'mcp__metro__grep', 'Bash', 'mcp__metro__bash', 'mcp__metro__bash_output', 'mcp__metro__bash_kill']);
    expect(runner.reader?.disallowedTools).toEqual(['WebFetch', 'mcp__metro__web_fetch']);
    expect(agentDefinitions([READER], false).reader?.tools).toEqual(['Read', 'Grep', 'Bash']);
  });

  test('reach the chat session through a private file the runner writes for that chat, and leave nothing behind', () => {
    const file = writeAgentFile([WORKER, READER], ROOT);
    expect(file).not.toBeNull();
    const path = file?.path ?? '';
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const cfg = runnerConfig({ ...env, METRO_RUNNER_AGENTS_FILE: path }, ROOT);
    expect(cfg.agents.map((agent) => agent.name)).toEqual(['worker', 'reader']);
    expect(Object.keys(chatOptions(cfg, METRO_CONFIG, null, deny, {}).agents ?? {})).toEqual(['worker', 'reader']);
    file?.remove();
    expect(existsSync(dirname(path))).toBe(false);
  });

  test('adds the route workers alongside sandbox agents without replacing their tools or chat hooks', () => {
    const model = 'claude-opus-5-5';
    const other = 'codex:gpt-6.3-astra';
    const cfg = runnerConfig(setupEnv(env, { model, models: [model, other], mode: 'auto', prompt: null }), ROOT);
    const workers = new WorkerModels();
    const name = Object.keys(workers.register({ model }, [other]).agents ?? {})[0] ?? '';
    cfg.agents = [WORKER, READER, { ...READER, name }];
    const options = chatOptions(cfg, METRO_CONFIG, null, deny, {}, null, true);
    const registered = workers.register(options, cfg.routeModels);
    expect(registered.agents?.worker).toEqual(options.agents?.worker);
    expect(registered.agents?.reader?.tools).toContain('mcp__metro__read_file');
    expect(registered.agents?.[name]?.model).toBe(other);
    expect(registered.disallowedTools).toContain('Bash');
    expect(registered.hooks?.PreToolUse?.slice(0, -1)).toEqual(options.hooks?.PreToolUse);
  });

  test('give a chat with no definitions, or an unreadable file, only the built-in agents', () => {
    expect(writeAgentFile([], ROOT)).toBeNull();
    expect(writeAgentFile(undefined, ROOT)).toBeNull();
    expect(readAgentFile(join(ROOT, 'missing.json'))).toEqual([]);
    expect(chatOptions(runnerConfig(env, ROOT), METRO_CONFIG, null, deny, {})).not.toHaveProperty('agents');
  });

  test("set the chat process's file and settings env, and never pass on a file the runner itself was started with", () => {
    const setup = { model: null, models: [], mode: 'auto' as const, prompt: null, env: { MAX_MCP_OUTPUT_TOKENS: '60000' } };
    const base = { PATH: '/usr/bin', METRO_RUNNER_AGENTS_FILE: '/tmp/old.json' };
    expect(setupEnv(base, setup, '/tmp/new.json')).toMatchObject({ MAX_MCP_OUTPUT_TOKENS: '60000', METRO_RUNNER_AGENTS_FILE: '/tmp/new.json' });
    expect(setupEnv(base, setup)).not.toHaveProperty('METRO_RUNNER_AGENTS_FILE');
  });
});
