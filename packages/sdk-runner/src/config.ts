import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { PermissionMode } from '@anthropic-ai/claude-agent-sdk';
import type { RunnerAgent } from '@metro-labs/core/runner-agents';
import { readAgentFile } from './runner-agent-file.js';

export interface RunnerConfig {
  mcpUrl: string;
  key: string;
  cwd: string;
  claude: string | null;
  model: string | null;
  routeModels: string[];
  permissionMode: PermissionMode;
  prompt: string | null;
  rulesFile: string | null;
  statePath: string;
  claudeDir: string;
  computer: string | null;
  agentHome: string;
  agents: RunnerAgent[];
}

const given = (value: string | undefined): string | null => {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

function modelList(value: string | undefined): string[] {
  try {
    const parsed: unknown = JSON.parse(given(value) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((model): model is string => typeof model === 'string' && model !== '') : [];
  } catch {
    return [];
  }
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = given(env[name]);
  if (value === null) throw new Error(`${name} is not set; start the runner with metro agent`);
  return value;
}

function realDir(dir: string): string {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}

export function runnerConfig(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): RunnerConfig {
  const home = given(env.HOME) ?? homedir();
  return {
    mcpUrl: required(env, 'METRO_RUNNER_MCP_URL'),
    key: required(env, 'METRO_AGENT_KEY'),
    cwd: realDir(cwd),
    claude: given(env.METRO_RUNNER_CLAUDE),
    model: given(env.METRO_RUNNER_MODEL),
    routeModels: modelList(env.METRO_RUNNER_ROUTE_MODELS),
    permissionMode: env.METRO_RUNNER_PERMISSION_MODE === 'bypass' ? 'bypassPermissions' : 'auto',
    prompt: given(env.METRO_RUNNER_PROMPT),
    rulesFile: given(env.METRO_RUNNER_RULES_FILE),
    statePath: given(env.METRO_RUNNER_STATE) ?? join(home, '.metro', 'agent-session.json'),
    claudeDir: given(env.CLAUDE_CONFIG_DIR) ?? join(home, '.claude'),
    computer: given(env.METRO_RUNNER_COMPUTER),
    agentHome: given(env.METRO_AGENT_HOME) ?? home,
    agents: readAgentFile(given(env.METRO_RUNNER_AGENTS_FILE)),
  };
}
