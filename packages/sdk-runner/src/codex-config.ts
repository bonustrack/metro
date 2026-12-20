import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHAT_MCP_HEADER, CHAT_MODEL_HEADER, chatModelFromText, chatModelText, COMPUTER_MCP_HEADER, isChatEffort, TURN_STREAM_HEADER, type ChatEffort, type ChatModel } from '@metro-labs/core/chat';
import { newId, parseId } from '@metro-labs/core/ids';
import { runnerConfig, type RunnerConfig } from './config.js';

const KEY_VAR = 'METRO_RUNNER_KEY';
export const CODEX_PICK_VAR = 'METRO_CODEX_PICK';
export const CODEX_EFFORT_VAR = 'METRO_CODEX_EFFORT';
const KEY_HEADER = 'x-metro-key';
const CODEX_COMPUTER = 'codex';
const PROVIDER = 'metro';
const SERVER = 'metro';

const EFFORTS: Readonly<Record<ChatEffort, string>> = { low: 'low', medium: 'medium', high: 'high', max: 'xhigh' };

export const codexEffort = (effort: ChatEffort | null): string | null => (effort === null ? null : EFFORTS[effort]);

export interface CodexPlaces {
  home: string;
  work: string;
}

export function codexPlaces(runnerHome: string, chat: string | null): CodexPlaces {
  const home = join(runnerHome, 'codex', parseId(chat) ?? `once-${newId()}`);
  return { home, work: join(home, 'work') };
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
  const pick = chatModelFromText(given(env[CODEX_PICK_VAR]) ?? '');
  if (gateway === null || pick === null) throw new Error(`ANTHROPIC_BASE_URL and ${CODEX_PICK_VAR} must be set; the runner starts this process for a Codex chat`);
  const effort = env[CODEX_EFFORT_VAR];
  const cfg = runnerConfig(env);
  return { cfg, gateway: gateway.replace(/\/+$/, ''), pick, effort: isChatEffort(effort) ? effort : null, bin: given(env.METRO_CODEX_BIN) ?? 'codex', home: given(env.HOME) ?? cfg.agentHome };
}

const quoted = (value: string): string => JSON.stringify(value);

const inline = (entries: Record<string, string>): string => `{ ${Object.entries(entries).map(([name, value]) => `${quoted(name)} = ${quoted(value)}`).join(', ')} }`;

interface CodexConfigInput {
  gateway: string;
  mcp: string;
  chat: string | null;
  stream: string | null;
  pick: ChatModel;
}

export function codexConfig(input: CodexConfigInput): string {
  const chat: Record<string, string> = input.chat === null ? {} : { [CHAT_MCP_HEADER]: input.chat };
  const stream: Record<string, string> = input.stream === null ? {} : { [TURN_STREAM_HEADER]: input.stream };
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
    `bearer_token_env_var = ${quoted(KEY_VAR)}`,
    `http_headers = ${inline({ [CHAT_MCP_HEADER]: '1', [COMPUTER_MCP_HEADER]: CODEX_COMPUTER, ...stream })}`,
    'default_tools_approval_mode = "approve"',
    '',
  ].join('\n');
}

export function writeCodexHome(places: CodexPlaces, config: string): void {
  mkdirSync(places.work, { recursive: true, mode: 0o700 });
  writeFileSync(join(places.home, 'config.toml'), config, { mode: 0o600 });
}

export function codexEnv(base: NodeJS.ProcessEnv, places: CodexPlaces, key: string): NodeJS.ProcessEnv {
  return {
    PATH: base.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    HOME: places.home,
    CODEX_HOME: places.home,
    ...(base.TMPDIR === undefined ? {} : { TMPDIR: base.TMPDIR }),
    [KEY_VAR]: key,
  };
}
