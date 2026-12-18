import { portOf, readConnectorsSetup } from '@metro-labs/connectors/setup';

export const DEFAULT_PORT = 8440;

export interface GatewayConfig {
  databaseUrl: string;
  key: Buffer;
  host: string;
  port: number;
}

export function readGatewayConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const databaseUrl = (env.DATABASE_URL ?? '').trim();
  if (databaseUrl === '') throw new Error('DATABASE_URL is not set, so gateway.metro.box cannot read model setups.');
  const setup = readConnectorsSetup(env);
  if (setup.key === null) throw new Error(`gateway.metro.box cannot start: ${setup.note}.`);
  return { databaseUrl, key: setup.key, host: (env.METRO_HTTP_HOST ?? '').trim() || '127.0.0.1', port: portOf(env.METRO_HTTP_PORT, DEFAULT_PORT) };
}
