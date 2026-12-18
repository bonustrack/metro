import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentsDir } from './local.js';
import { currentVersion } from './version.js';
import { serveLockedBy, serveStateDir } from './control.js';
import { findBun, localPort, spawnPlan, type DaemonPlan } from './runtime.js';
import { prepareRuntime, type PreparedRuntime } from './runtime-install.js';
import { holdUntilStart, type HoldInfo } from './hold.js';

const SCRUBBED = new Set(['DATABASE_URL']);
const PORT_FLAG = /^--port=(.*)$/;
const OWNER_FLAG = /^--owner=(.*)$/;
const PUBLIC_URL_FLAG = /^--public-url=(.*)$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const USAGE = 'usage: metro serve --public-url https://<address> [--port <n>] [--owner <organization id>]';

interface ServeOptions {
  runtime: PreparedRuntime;
  port: number;
  publicUrl: string;
  owner: string | null;
}

export interface ServeArgs {
  port: number;
  owner: string | null;
  ignoredOwner?: string;
  publicUrl: string | null;
}

function portOf(raw: string | undefined): number {
  const n = Number(raw);
  if (raw === undefined || raw === '' || !Number.isInteger(n) || n < 1 || n > 65535)
    throw new Error(`'${raw ?? ''}' is not a port — ${USAGE}`);
  return n;
}


const ORGANIZATION = /^org_[A-Za-z0-9]{10,64}$/;

function ownerOf(raw: string | undefined): Pick<ServeArgs, 'owner' | 'ignoredOwner'> {
  if (raw !== undefined && ORGANIZATION.test(raw)) return { owner: raw };
  if (raw !== undefined && ADDRESS.test(raw)) return { owner: null, ignoredOwner: raw };
  throw new Error(`'${raw ?? ''}' is not an organization id (org_…) — ${USAGE}`);
}

function publicUrlOf(raw: string | undefined): string {
  const text = raw ?? '';
  const url = URL.canParse(text) ? new URL(text) : null;
  if (url?.protocol !== 'https:' || url.href !== `${url.origin}/`)
    throw new Error(`'${text}' is not an https address with nothing after the host name: ${USAGE}`);
  return url.origin;
}

function readPublicUrl(argv: string[], i: number): { url: string; used: number } | null {
  const arg = argv[i] ?? '';
  const inline = PUBLIC_URL_FLAG.exec(arg);
  if (inline) return { url: publicUrlOf(inline[1]), used: 0 };
  return arg === '--public-url' ? { url: publicUrlOf(argv[i + 1]), used: 1 } : null;
}

export function parseServeArgs(argv: string[]): ServeArgs {
  let port = localPort();
  let owner: Pick<ServeArgs, 'owner' | 'ignoredOwner'> = { owner: null };
  let publicUrl: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    const given = readPublicUrl(argv, i);
    if (given !== null) {
      publicUrl = given.url;
      i += given.used;
      continue;
    }
    const inlineOwner = OWNER_FLAG.exec(arg);
    if (inlineOwner) {
      owner = ownerOf(inlineOwner[1]);
      continue;
    }
    if (arg === '--owner') {
      owner = ownerOf(argv[i + 1]);
      i += 1;
      continue;
    }
    const inline = PORT_FLAG.exec(arg);
    if (inline) {
      port = portOf(inline[1]);
      continue;
    }
    if (arg === '--port' || arg === '-p') {
      port = portOf(argv[i + 1]);
      i += 1;
      continue;
    }
    throw new Error(`unknown argument '${arg}' — ${USAGE}`);
  }
  return { port, ...owner, publicUrl };
}

export function requirePublicUrl(args: Pick<ServeArgs, 'publicUrl'>): string {
  if (args.publicUrl !== null) return args.publicUrl;
  throw new Error(
    '--public-url is required: pass the https address the reverse proxy in front of this machine serves it at, ' +
      'for example  --public-url https://metro-abc123.agents.metro.box',
  );
}

export function requireOwner(args: Pick<ServeArgs, 'owner' | 'ignoredOwner'>, dir = agentsDir()): void {
  if (args.ignoredOwner !== undefined) {
    process.stderr.write(`--owner ${args.ignoredOwner} is a wallet address, which metro ignores: the organization id in ${join(dir, '.owner')} decides who signs in\n`);
    return;
  }
  if (args.owner !== null || existsSync(join(dir, '.owner'))) return;
  throw new Error(
    'no owner is set for this machine, so nobody could sign in.\n' +
      'Pass the organization that owns it once; it is remembered in ' +
      join(dir, '.owner') +
      ':\n  metro serve --owner <org_…>',
  );
}

function readOwner(dir = agentsDir()): string | null {
  try {
    const raw = readFileSync(join(dir, '.owner'), 'utf8').trim();
    return ORGANIZATION.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

const listenHost = (): string => process.env.METRO_HTTP_HOST ?? '0.0.0.0';

function holdInfo(port: number, owner: string | null): HoldInfo {
  return {
    port,
    host: listenHost(),
    owner: owner ?? readOwner(),
    version: currentVersion(),
    lockFile: join(process.env.METRO_STATE_DIR ?? serveStateDir(), '.tail-lock'),
  };
}

export function servePlan(opts: ServeOptions): DaemonPlan {
  const env: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !SCRUBBED.has(key)),
  );
  return {
    command: findBun(),
    args: [opts.runtime.entry],
    cwd: opts.runtime.dir,
    env: {
      ...env,
      METRO_VERSION: currentVersion(),
      METRO_CLI_BIN: process.argv[1] ?? '',
      METRO_WEBHOOK_PORT: String(opts.port),
      METRO_HTTP_HOST: listenHost(),
      METRO_TRAINS_DIR: opts.runtime.trains,
      METRO_RUNTIME_STORE: opts.runtime.dir,
      METRO_RUNTIME_MANIFEST: opts.runtime.manifest,
      METRO_STATE_DIR: process.env.METRO_STATE_DIR ?? serveStateDir(),
      METRO_PUBLIC_URL: opts.publicUrl,
      ...(opts.owner === null ? {} : { METRO_OWNER: opts.owner }),
    },
  };
}

export function serve(argv: string[]): Promise<number> {
  const args = parseServeArgs(argv);
  const { port, owner } = args;
  const publicUrl = requirePublicUrl(args);
  const running = serveLockedBy();
  if (running !== null)
    throw new Error(
      `a metro serve daemon is already running on this machine (pid ${String(running)}). ` +
        'Stop it first: metro stop',
    );
  requireOwner(args);
  process.stderr.write(`Starting a metro daemon of your own on port ${String(port)}, published at ${publicUrl}\n`);
  return spawnPlan(
    () => servePlan({ runtime: prepareRuntime(), port, owner, publicUrl }),
    () => holdUntilStart(holdInfo(port, owner)),
  );
}
