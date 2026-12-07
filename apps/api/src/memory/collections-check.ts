import postgres from 'postgres';
import { errMsg, log, logFatalSync } from '@metro-labs/core/log';
import { causesOf } from '@metro-labs/http/api-http';
import { memoryKeys, openPath, type MemoryKeys } from '@metro-labs/connectors/memory-seal';
import { readConnectorsSetup } from '@metro-labs/connectors/setup';

interface OwnNote {
  id: string;
  owner: string;
  space: string;
}

interface Tally {
  notes: number;
  inCollections: number;
  unopened: number;
}

const RESERVED = 'collections';

const isReserved = (path: string): boolean => path === RESERVED || path.startsWith(`${RESERVED}/`);

function tallied(keys: MemoryKeys, rows: readonly (OwnNote & { path: string })[]): Map<string, Tally> {
  const tallies = new Map<string, Tally>();
  for (const row of rows) {
    const tally = tallies.get(row.space) ?? { notes: 0, inCollections: 0, unopened: 0 };
    tally.notes += 1;
    try {
      if (isReserved(openPath(keys, { owner: row.owner, space: row.space, note: row.id }, row.path))) tally.inCollections += 1;
    } catch {
      tally.unopened += 1;
    }
    tallies.set(row.space, tally);
  }
  return tallies;
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL?.trim() ?? '';
  if (url === '') throw new Error('DATABASE_URL is not set');
  const { key, note } = readConnectorsSetup();
  if (key === null) throw new Error(note);
  const sql = postgres(url, { max: 1, prepare: false, connection: { application_name: 'metro-api-collections-check' }, onnotice: () => undefined });
  try {
    const rows = await sql<(OwnNote & { path: string })[]>`
      SELECT n.id, n.owner, coalesce(n.store, n.agent) AS space, n.path FROM memory_notes n
      WHERE NOT n.deleted AND (n.agent IS NOT NULL OR EXISTS (SELECT 1 FROM agents a WHERE a.id = n.store))`;
    const tallies = tallied(memoryKeys(key), rows);
    for (const [agent, tally] of tallies) if (tally.inCollections > 0 || tally.unopened > 0) log.info({ agent, ...tally }, 'memory: own notes under collections/');
    const found = [...tallies.values()].reduce((sum, tally) => sum + tally.inCollections, 0);
    log.info({ agents: tallies.size, notes: rows.length, inCollections: found }, found === 0 ? 'memory: no own note is under collections/' : 'memory: rename these notes before the release');
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().then(
  () => undefined,
  (err: unknown) => {
    logFatalSync({ err: errMsg(err), ...causesOf(err) }, 'memory: the collections check failed');
    process.exit(1);
  },
);
