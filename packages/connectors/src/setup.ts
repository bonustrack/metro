import { errMsg, log, logFatalSync } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { connectorsKeyOf } from './secrets.js';

export interface ConnectorsSetup {
  key: Buffer | null;
  note: string;
}

export function readConnectorsSetup(env: NodeJS.ProcessEnv = process.env): ConnectorsSetup {
  const text = (env.METRO_CONNECTORS_KEY ?? '').trim();
  if (text === '') return { key: null, note: 'METRO_CONNECTORS_KEY is unset, so no connector secret can be kept or delivered' };
  const key = connectorsKeyOf(text);
  if (key === null) return { key: null, note: 'METRO_CONNECTORS_KEY must be 32 bytes in base64 (openssl rand -base64 32), so no connector secret can be kept or delivered' };
  return { key, note: 'connector secrets are sealed with METRO_CONNECTORS_KEY' };
}

export function portOf(text: string | undefined, fallback: number): number {
  const value = (text ?? '').trim();
  if (value === '') return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('METRO_HTTP_PORT must be a port number from 1 to 65535.');
  return port;
}

export function configOrExit<T>(read: () => T, refusal: string): T {
  try {
    return read();
  } catch (err) {
    logFatalSync({ err: errMsg(err) }, refusal);
    return process.exit(1);
  }
}

export function announceConnectorsSetup(setup: ConnectorsSetup): void {
  const fields = { sealing: setup.key !== null };
  if (setup.key === null) log.warn(fields, `connectors: ${setup.note}`);
  else log.info(fields, `connectors: ${setup.note}`);
}

export function sealingKey(deps: { key: () => Buffer | null }): Buffer {
  const key = deps.key();
  if (key === null) throw new ApiError('Metro cannot keep connector secrets yet: METRO_CONNECTORS_KEY is not set.', 503);
  return key;
}
