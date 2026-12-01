import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { errMsg, log, logFatalSync } from '@metro-labs/core/log';
import { causesOf } from '@metro-labs/http/api-http';
import { CONNECT_SECONDS, withConnectRetries } from './migrate-retry.js';

const MIGRATIONS = fileURLToPath(new URL('../../drizzle', import.meta.url));

async function migrateOnce(url: string): Promise<void> {
  const sql = postgres(url, { max: 1, prepare: false, connect_timeout: CONNECT_SECONDS, connection: { application_name: 'metro-api-migrate' }, onnotice: () => undefined });
  try {
    await migrate(drizzle(sql), { migrationsFolder: MIGRATIONS });
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL?.trim() ?? '';
  if (url === '') throw new Error('DATABASE_URL is not set');
  await withConnectRetries(() => migrateOnce(url));
}

main().then(
  () => {
    log.info({}, 'db: migrations applied');
  },
  (err: unknown) => {
    logFatalSync({ err: errMsg(err), ...causesOf(err) }, 'db: migrations failed');
    process.exit(1);
  },
);
