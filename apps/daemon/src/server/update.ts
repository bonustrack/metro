import { execFile } from 'node:child_process';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { sessionRoute } from '@metro-labs/http/api-http';
import { isRecord } from '@metro-labs/core/is-record';
import { METRO_VERSION } from '@metro-labs/core/version';

const PATH = '/api/update';
const CHECK_TTL_MS = 10 * 60_000;
const CHECK_TIMEOUT_MS = 30_000;
const UPDATE_TIMEOUT_MS = 5 * 60_000;
const RESTART_DELAY_MS = 500;
const BUSY_WAIT_MS = 6 * 60 * 60_000;
const BUSY_STEP_MS = 5_000;
const OUTPUT_TAIL = 800;

interface UpdateCheck {
  current: string;
  latest: string;
  newer: boolean;
}

interface UpdateResult {
  updated: boolean;
  version: string;
  restarting: boolean;
  waiting?: true;
}

export interface UpdateApiDeps {
  restart: () => void;
  busy?: () => boolean;
  cliBin?: () => string;
  waitMs?: number;
  stepMs?: number;
}

let waitingSince: number | null = null;

export function restartWhenIdle(deps: UpdateApiDeps): void {
  if (waitingSince !== null) return;
  const since = Date.now();
  waitingSince = since;
  const tick = (): void => {
    const waited = Date.now() - since;
    if (deps.busy?.() !== true || waited >= (deps.waitMs ?? BUSY_WAIT_MS)) {
      waitingSince = null;
      log.info({ waitedMs: waited, working: deps.busy?.() === true }, 'update-api: metro restarts on the version it installed');
      deps.restart();
      return;
    }
    setTimeout(tick, deps.stepMs ?? BUSY_STEP_MS).unref();
  };
  setTimeout(tick, deps.stepMs ?? BUSY_STEP_MS).unref();
}

const cliBinFromEnv = (): string => process.env.METRO_CLI_BIN?.trim() ?? '';

function runCli(bin: string, args: string[], timeout: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [bin, ...args], { timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err === null) resolve({ stdout, stderr });
      else reject(new ApiError(`metro update failed: ${(stderr || err.message).trim().slice(-OUTPUT_TAIL)}`, 502));
    });
  });
}

let cached: { at: number; check: UpdateCheck } | null = null;

function parseCheck(raw: string): UpdateCheck {
  let body: unknown;
  try {
    body = JSON.parse(raw.trim().split('\n').at(-1) ?? '');
  } catch {
    throw new ApiError('metro update --check returned no report', 502);
  }
  if (!isRecord(body) || typeof body.current !== 'string' || typeof body.latest !== 'string')
    throw new ApiError('metro update --check returned an unexpected report', 502);
  return { current: body.current, latest: body.latest, newer: body.newer === true };
}

async function check(bin: string, fresh = false, now = Date.now()): Promise<UpdateCheck> {
  if (!fresh && cached !== null && now - cached.at < CHECK_TTL_MS) return cached.check;
  const out = await runCli(bin, ['update', '--check'], CHECK_TIMEOUT_MS);
  cached = { at: now, check: parseCheck(out.stdout) };
  return cached.check;
}

async function apply(bin: string, deps: UpdateApiDeps): Promise<UpdateResult> {
  const before = await check(bin, true);
  if (!before.newer) return { updated: false, version: before.current, restarting: false };
  const out = await runCli(bin, ['update'], UPDATE_TIMEOUT_MS);
  cached = null;
  if (deps.busy?.() === true) {
    log.info({ from: before.current, to: before.latest, waitHoursAtMost: (deps.waitMs ?? BUSY_WAIT_MS) / 3_600_000 }, 'update-api: metro updated; it restarts once nothing runs in its chats');
    restartWhenIdle(deps);
    return { updated: true, version: before.latest, restarting: false, waiting: true };
  }
  log.info({ from: before.current, to: before.latest, output: out.stderr.trim().slice(-OUTPUT_TAIL) }, 'update-api: metro updated, restarting');
  setTimeout(() => {
    deps.restart();
  }, RESTART_DELAY_MS).unref();
  return { updated: true, version: before.latest, restarting: true };
}

function binOrThrow(deps: UpdateApiDeps): string {
  const bin = (deps.cliBin ?? cliBinFromEnv)();
  if (bin === '')
    throw new ApiError('this daemon was not started by metro serve, so it cannot update itself: run metro update on the machine', 400);
  return bin;
}

export function handleUpdateRequest(req: IncomingMessage, res: ServerResponse, deps: UpdateApiDeps): boolean {
  return sessionRoute(req, res, { methods: { [PATH]: ['GET', 'POST'] }, admin: ['POST'], label: 'update-api' }, async () => {
    const bin = binOrThrow(deps);
    if (req.method === 'GET') return { ...(await check(bin)), running: METRO_VERSION, waiting: waitingSince !== null };
    return apply(bin, deps);
  });
}
