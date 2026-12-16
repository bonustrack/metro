import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentsDir } from './local.js';
import { currentVersion } from './version.js';
import { serveLockedBy, serveStateDir } from './control.js';
import { findBun, localPort, spawnPlan, type DaemonPlan } from './runtime.js';
import { prepareRuntime, type PreparedRuntime } from './runtime-install.js';
import { ensureNodeName } from './node-name.js';
import { holdUntilStart, type HoldInfo } from './hold.js';

const SCRUBBED = new Set(['DATABASE_URL']);
const PORT_FLAG = /^--port=(.*)$/;
const OWNER_FLAG = /^--owner=(.*)$/;
const PUBLIC_URL_FLAG = /^--public-url=(.*)$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const USAGE = 'usage: metro serve [--port <n>] [--owner <organization id>] [--public-url https://<address>]';
const TUNNEL_FLAG = /^--(no-)?tunnel(=.*)?$/;
const TAILSCALE_APP = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';

interface ServeOptions {
  runtime: PreparedRuntime;
  port: number;
  tailscaleBin: string | null;
  publicUrl: string | null;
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
    if (TUNNEL_FLAG.test(arg))
      throw new Error('--tunnel is gone: metro serve publishes through Tailscale Funnel, or at --public-url: ' + USAGE);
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

const listenHost = (publicUrl: string | null): string => process.env.METRO_HTTP_HOST ?? (publicUrl === null ? '127.0.0.1' : '0.0.0.0');

function holdInfo(port: number, owner: string | null, tailscaleBin: string | null, publicUrl: string | null): HoldInfo {
  return {
    port,
    host: listenHost(publicUrl),
    owner: owner ?? readOwner(),
    version: currentVersion(),
    funnel: tailscaleBin,
    lockFile: join(process.env.METRO_STATE_DIR ?? serveStateDir(), '.tail-lock'),
  };
}

function tailscaleStatus(bin: string): { ok: true } | { ok: false; state: string } {
  const run = spawnSync(bin, ['status', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  if (run.error !== undefined || run.status !== 0) return { ok: false, state: 'not running' };
  try {
    const parsed = JSON.parse(run.stdout) as { BackendState?: unknown; Self?: { Online?: unknown } };
    if (parsed.BackendState !== 'Running') return { ok: false, state: String(parsed.BackendState) };
    if (parsed.Self?.Online === false) return { ok: false, state: 'Running, but not connected to the tailnet: the machine may have been removed from it' };
    return { ok: true };
  } catch {
    return { ok: false, state: 'unreadable' };
  }
}

export function findTailscale(candidates = ['tailscale', TAILSCALE_APP]): string {
  const bin = candidates.find(
    (c) => spawnSync(c, ['version'], { stdio: 'ignore' }).status === 0,
  );
  if (bin === undefined)
    throw new Error(
      'metro serve needs Tailscale on this machine: the daemon is published through Tailscale Funnel.\n' +
        'macOS:  brew install --cask tailscale   (or the App Store app)\n' +
        'Linux:  curl -fsSL https://tailscale.com/install.sh | sh\n' +
        'Then sign the machine in:  tailscale up',
    );
  const status = tailscaleStatus(bin);
  if (!status.ok)
    throw new Error(
      `Tailscale is installed but this machine is not connected (${status.state}). Sign it in first:  tailscale up\n` +
        'Funnel also has to be enabled once on your tailnet: https://tailscale.com/kb/1223/funnel',
    );
  return bin;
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
      METRO_HTTP_HOST: listenHost(opts.publicUrl),
      METRO_TRAINS_DIR: opts.runtime.trains,
      METRO_RUNTIME_STORE: opts.runtime.dir,
      METRO_RUNTIME_MANIFEST: opts.runtime.manifest,
      METRO_STATE_DIR: process.env.METRO_STATE_DIR ?? serveStateDir(),
      ...(opts.tailscaleBin === null ? { METRO_PUBLIC_URL: opts.publicUrl ?? '' } : { METRO_TUNNEL: 'tailscale', METRO_TAILSCALE_BIN: opts.tailscaleBin }),
      ...(opts.owner === null ? {} : { METRO_OWNER: opts.owner }),
    },
  };
}

export function serve(argv: string[]): Promise<number> {
  const args = parseServeArgs(argv);
  const { port, owner } = args;
  const running = serveLockedBy();
  if (running !== null)
    throw new Error(
      `a metro serve daemon is already running on this machine (pid ${String(running)}). ` +
        'Stop it first: metro stop',
    );
  requireOwner(args);
  const { publicUrl } = args;
  const tailscaleBin = publicUrl === null ? findTailscale() : null;
  const published = tailscaleBin === null ? `at ${publicUrl ?? ''}` : `as ${ensureNodeName(tailscaleBin)} on your tailnet`;
  process.stderr.write(`Starting a metro daemon of your own on port ${String(port)}, published ${published}\n`);
  return spawnPlan(
    () => servePlan({ runtime: prepareRuntime(), port, owner, tailscaleBin, publicUrl }),
    () => holdUntilStart(holdInfo(port, owner, tailscaleBin, publicUrl)),
  );
}
