import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { STORE_ENTRY, daemonEntry, findBun, runtimeDir } from './runtime.js';

const MANIFEST_FILE = 'stations.json';
const OLD_MARKETPLACE = 'marketplace';
const METRO_SOURCES = join('node_modules', '@metro-labs');
const INSTALL_TIMEOUT_MS = 15 * 60_000;

export interface PreparedRuntime {
  dir: string;
  entry: string;
}

interface PrepareOptions {
  sources?: string;
  store?: string;
  bun?: string;
  log?: (line: string) => void;
}

export function runtimeStore(): string {
  const env = process.env.METRO_RUNTIME_STORE?.trim() ?? '';
  return env === '' ? join(homedir(), '.metro', 'runtime') : env;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export const ranges = (raw: unknown): Record<string, string> =>
  isRecord(raw)
    ? Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string'))
    : {};

function readDependencies(path: string): Record<string, string> {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!isRecord(raw)) throw new Error(`${path} is not a runtime manifest`);
  return ranges(raw.core);
}

const packageText = (deps: Record<string, string>): string =>
  `${JSON.stringify({ name: 'metro-runtime', private: true, dependencies: deps }, null, 2)}\n`;

export const installedAlready = (store: string, deps: Record<string, string>): boolean =>
  existsSync(join(store, 'node_modules', '.metro-installed')) && readOrNull(join(store, 'package.json')) === packageText(deps);

export function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

function syncSources(sources: string, store: string): boolean {
  const shim = join(sources, STORE_ENTRY);
  if (existsSync(shim)) copyFileSync(shim, join(store, STORE_ENTRY));
  const stamp = readOrNull(join(sources, 'runtime.json'));
  if (stamp !== null && readOrNull(join(store, 'runtime.json')) === stamp) return false;
  rmSync(join(store, METRO_SOURCES), { recursive: true, force: true });
  cpSync(join(sources, METRO_SOURCES), join(store, METRO_SOURCES), { recursive: true });
  rmSync(join(store, OLD_MARKETPLACE), { recursive: true, force: true });
  if (stamp !== null) writeFileSync(join(store, 'runtime.json'), stamp);
  return true;
}

export function installDependencies(
  store: string,
  deps: Record<string, string>,
  bun: string,
  log: (line: string) => void,
): boolean {
  const wanted = packageText(deps);
  const marker = join(store, 'node_modules', '.metro-installed');
  if (existsSync(marker) && readOrNull(join(store, 'package.json')) === wanted) return false;
  rmSync(marker, { force: true });
  writeFileSync(join(store, 'package.json'), wanted);
  log(`Installing Metro's packages into ${store}`);
  const run = spawnSync(bun, ['install', '--no-summary', '--no-progress'], {
    cwd: store,
    stdio: ['ignore', 'inherit', 'inherit'],
    timeout: INSTALL_TIMEOUT_MS,
  });
  if (run.error !== undefined || run.status !== 0)
    throw new Error(`bun install failed in ${store}: ${run.error?.message ?? `exit ${String(run.status)}`}`);
  writeFileSync(marker, `${new Date().toISOString()}\n`);
  return true;
}

export function prepareRuntime(opts: PrepareOptions = {}): PreparedRuntime {
  const sources = opts.sources ?? runtimeDir();
  const deps = readDependencies(join(sources, MANIFEST_FILE));
  const store = opts.store ?? runtimeStore();
  const log =
    opts.log ??
    ((line: string): void => {
      process.stderr.write(`${line}\n`);
    });
  mkdirSync(store, { recursive: true });
  syncSources(sources, store);
  installDependencies(store, deps, opts.bun ?? findBun(), log);
  return { dir: store, entry: daemonEntry(store) };
}
