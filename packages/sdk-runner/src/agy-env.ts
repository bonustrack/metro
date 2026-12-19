import { homedir } from 'node:os';
import { RUNNER_PROXY_PORT } from '@metro-labs/core/runner-link';

const PROXY_VARS: readonly string[] = ['HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy'];

export function agyBin(env: NodeJS.ProcessEnv): string {
  const given = (env.METRO_AGY_BIN ?? '').trim();
  return given === '' ? 'agy' : given;
}

function daemonHost(env: NodeJS.ProcessEnv): string {
  try {
    const host = new URL(env.METRO_RUNNER_DAEMON ?? '').hostname;
    if (host !== '') return host;
  } catch {
    throw new Error('METRO_RUNNER_DAEMON is not the address of the agent\'s daemon, so agy cannot reach Google');
  }
  throw new Error('METRO_RUNNER_DAEMON names no host, so agy cannot reach Google');
}

export function agyEnv(base: NodeJS.ProcessEnv, key: string): NodeJS.ProcessEnv {
  const host = daemonHost(base);
  const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(base).filter(([name]) => !PROXY_VARS.includes(name)));
  return {
    ...env,
    HOME: base.HOME ?? homedir(),
    HTTPS_PROXY: `http://runner:${encodeURIComponent(key)}@${host}:${String(RUNNER_PROXY_PORT)}`,
    NO_PROXY: `${host},127.0.0.1,localhost`,
  };
}
