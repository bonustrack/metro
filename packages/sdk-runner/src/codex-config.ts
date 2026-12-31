import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHAT_MCP_HEADER, CHAT_MODEL_HEADER, chatModelText, COMPUTER_MCP_HEADER, EPHEMERAL_MCP_HEADER, TURN_STREAM_HEADER, type ChatEffort, type ChatModel } from '@metro-labs/core/chat';
import { CODEX_COMPUTER } from '@metro-labs/core/chat-tools';
import { newId, parseId } from '@metro-labs/core/ids';
import { runnerConfig, type RunnerConfig } from './config.js';
import type { PrivateHome } from './private-home.js';
import { effortOf, PICK_VAR, pickOf } from './runtime-env.js';

const KEY_VAR = 'METRO_RUNNER_KEY';
const KEY_HEADER = 'x-metro-key';
const PROVIDER = 'metro';
const SERVER = 'metro';

const EFFORTS: Readonly<Record<ChatEffort, string>> = { low: 'low', medium: 'medium', high: 'high', max: 'xhigh', persistent: 'persistent' };

export const codexEffort = (effort: ChatEffort | null): string | null => (effort === null ? null : EFFORTS[effort]);

export interface CodexPlaces {
  home: string;
  work: string;
  tmp?: string;
}

export function codexPlaces(runnerHome: string, chat: string | null, secret: PrivateHome | null = null): CodexPlaces {
  const home = secret?.path ?? join(runnerHome, 'codex', parseId(chat) ?? `once-${newId()}`);
  return { home, work: join(home, 'work'), ...(secret === null ? {} : { tmp: secret.tmp }) };
}

export interface CodexSettings {
  cfg: RunnerConfig;
  gateway: string;
  pick: ChatModel;
  effort: ChatEffort | null;
  bin: string;
  home: string;
}

const given = (value: string | undefined): string | null => (value === undefined || value.trim() === '' ? null : value.trim());

export function codexSettings(env: NodeJS.ProcessEnv = process.env): CodexSettings {
  const gateway = given(env.ANTHROPIC_BASE_URL);
  const pick = pickOf(env);
  if (gateway === null || pick === null) throw new Error(`ANTHROPIC_BASE_URL and ${PICK_VAR} must be set; the runner starts this process for a Codex chat`);
  const cfg = runnerConfig(env);
  return { cfg, gateway: gateway.replace(/\/+$/, ''), pick, effort: effortOf(env), bin: given(env.METRO_CODEX_BIN) ?? 'codex', home: given(env.HOME) ?? cfg.agentHome };
}

const quoted = (value: string): string => JSON.stringify(value);

const inline = (entries: Record<string, string>): string => `{ ${Object.entries(entries).map(([name, value]) => `${quoted(name)} = ${quoted(value)}`).join(', ')} }`;

interface CodexConfigInput {
  gateway: string;
  mcp: string;
  chat: string | null;
  stream: string | null;
  pick: ChatModel;
  ephemeral?: boolean;
}

export function codexConfig(input: CodexConfigInput): string {
  const chat: Record<string, string> = input.chat === null ? {} : { [CHAT_MCP_HEADER]: input.chat };
  const stream: Record<string, string> = input.stream === null ? {} : { [TURN_STREAM_HEADER]: input.stream };
  const privateMark: Record<string, string> = input.ephemeral === true ? { [EPHEMERAL_MCP_HEADER]: '1' } : {};
  return [
    `model = ${quoted(input.pick.model)}`,
    `model_provider = ${quoted(PROVIDER)}`,
    'approval_policy = "never"',
    'sandbox_mode = "read-only"',
    '',
    '[features]',
    'shell_tool = false',
    'unified_exec = false',
    'goals = false',
    '',
    '[tools.experimental_request_user_input]',
    'enabled = false',
    '',
    '[skills]',
    'include_instructions = false',
    '',
    '[skills.bundled]',
    'enabled = false',
    '',
    '[analytics]',
    'enabled = false',
    '',
    '[history]',
    'persistence = "none"',
    '',
    `[model_providers.${PROVIDER}]`,
    'name = "Metro"',
    `base_url = ${quoted(`${input.gateway}/v1`)}`,
    'wire_api = "responses"',
    `env_http_headers = ${inline({ [KEY_HEADER]: KEY_VAR })}`,
    `http_headers = ${inline({ ...chat, [CHAT_MODEL_HEADER]: chatModelText(input.pick) })}`,
    '',
    `[mcp_servers.${SERVER}]`,
    `url = ${quoted(input.mcp)}`,
    'tool_timeout_sec = 1860',
    `bearer_token_env_var = ${quoted(KEY_VAR)}`,
    `http_headers = ${inline({ [CHAT_MCP_HEADER]: '1', [COMPUTER_MCP_HEADER]: CODEX_COMPUTER, ...privateMark, ...stream })}`,
    'default_tools_approval_mode = "approve"',
    '',
  ].join('\n');
}

export function writeCodexHome(places: CodexPlaces, config: string): void {
  mkdirSync(places.work, { recursive: true, mode: 0o700 });
  writeFileSync(join(places.home, 'config.toml'), config, { mode: 0o600 });
}

export function codexEnv(base: NodeJS.ProcessEnv, places: CodexPlaces, key: string): NodeJS.ProcessEnv {
  const tmp = places.tmp ?? base.TMPDIR;
  return {
    PATH: base.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    HOME: places.home,
    CODEX_HOME: places.home,
    ...(tmp === undefined ? {} : { TMPDIR: tmp }),
    [KEY_VAR]: key,
  };
}
