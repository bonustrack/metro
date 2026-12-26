import { homedir } from 'node:os';
import type { ChatModel } from '@metro-labs/core/chat';
import { parseId } from '@metro-labs/core/ids';
import type { PrivateHome } from './private-home.js';

const KEPT_VARS: readonly string[] = ['PATH', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TMPDIR', 'TZ', 'TERM', 'SHELL'];
const GEMINI_ROUTE = '/gateway/gemini';

export function agyBin(env: NodeJS.ProcessEnv): string {
  const given = (env.METRO_AGY_BIN ?? '').trim();
  return given === '' ? 'agy' : given;
}

function daemonUrl(env: NodeJS.ProcessEnv): URL {
  try {
    const url = new URL(env.METRO_RUNNER_DAEMON ?? '');
    if (url.hostname !== '') return url;
  } catch {
    throw new Error("METRO_RUNNER_DAEMON is not the address of the agent's daemon, so agy cannot reach its model");
  }
  throw new Error('METRO_RUNNER_DAEMON names no host, so agy cannot reach its model');
}

export function geminiGatewayUrl(env: NodeJS.ProcessEnv, chat: string | null, pick: ChatModel): string {
  const id = parseId(chat);
  if (id === null) throw new Error('Metro named no chat for this agy session, so agy cannot reach its model');
  return `${daemonUrl(env).origin}${GEMINI_ROUTE}/${id}/${pick.connection}/${encodeURIComponent(pick.model)}`;
}

export function agyChatEnv(base: NodeJS.ProcessEnv, key: string, gateway: string, secret: PrivateHome | null = null): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(KEPT_VARS.flatMap((name) => (base[name] === undefined ? [] : [[name, base[name]]])));
  return { ...kept, ...(secret === null ? {} : { TMPDIR: secret.tmp }), HOME: secret?.path ?? base.HOME ?? homedir(), AGY_LLM_GATEWAY_URL: gateway, AGY_LLM_GATEWAY_API_KEY: key, AGY_CLI_DISABLE_AUTO_UPDATE: '1' };
}
