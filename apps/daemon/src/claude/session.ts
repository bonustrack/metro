import { spawn } from 'node:child_process';
import { ApiError } from '@metro-labs/http/api-error';
import type { RunnerActivity } from '@metro-labs/core/runner-activity';
import { readAgentActivity } from './runner-activity.js';
import { sdkAlive, stopSdkRunner } from './runner-process.js';
import { syncAgentView } from '../agent-user/view.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { isRecord } from '@metro-labs/core/is-record';
import { readJson, writeJson } from '@metro-labs/core/secure-fs';
import { METRO_VERSION } from '@metro-labs/core/version';
import { agentsDir, listAgentFiles } from '../agents/files.js';
import { primaryRoute, setupNotReady, type ModelSetup } from '@metro-labs/inference/model-config';
import { effectiveSetup } from '../gateway/effective.js';
import { inSessionScope } from './memory.js';
import { runningAsRoot } from '../metro-user/privilege.js';
import { AgentTimeout, runCommand, type RunLimits } from '../agent-user/agent-async.js';
import { agentUser, agentUserMissing, agentViewDir, asAgent, asAgentSession, claudeHome, tmuxBin } from '../agent-user/user.js';
import { memoryCopyEnv } from '../agent-memory/agent-memory.js';
import { sessionHold } from './session-hold.js';

function sessionEnv(): Record<string, string> {
  const user = agentUser();
  const memory = memoryCopyEnv();
  if (user === null) return memory;
  const port = process.env.METRO_WEBHOOK_PORT?.trim() ?? '';
  return { METRO_AGENTS_DIR: agentViewDir(user), ...(port === '' ? {} : { METRO_WEBHOOK_PORT: port }), ...memory };
}

const SESSION_NAME = 'metro';
const STATE_FILE = 'claude-session.json';
const WATCH_MS = 15_000;
const STRIKE_WINDOW_MS = 60_000;
const MAX_STRIKES = 5;
const PAUSE_MS = 30 * 60_000;
const PREPARE_MS = 16 * 60_000;
const TMUX_MS = 10_000;
const LAUNCH_MS = 30_000;
const TMUX_OUTPUT_MAX = 64 * 1024;
export const UPDATE_WAIT_MS = 6 * 60 * 60_000;
const BUSY_PHASES: ReadonlySet<string> = new Set(['working', 'compacting', 'approval']);
const LIVE_CALL: ReadonlySet<string> = new Set(['started', 'accepted', 'queued', 'speaking']);

export interface SessionDeps {
  tmux?: string;
  tmuxWaitMs?: number;
  metro?: string[];
  home?: string;
  agents?: string;
  model?: () => ModelSetup;
  now?: () => number;
  version?: string;
}

export interface SessionStatus {
  name: string;
  running: boolean;
  activity?: RunnerActivity | null;
  autostart: boolean;
  blocked: string | null;
  lastStartedAt: string | null;
  lastError: string | null;
}

export interface SessionSnapshot {
  running: boolean;
  activity: RunnerActivity | null;
  lastStartedAt: string | null;
}

interface Memory {
  lastStartedAt: number | null;
  lastError: string | null;
  strikes: number;
  pausedUntil: number;
  staleVersion: string | null;
  staleSince: number;
  waitTold: boolean;
}

const memory: Memory = { lastStartedAt: null, lastError: null, strikes: 0, pausedUntil: 0, staleVersion: null, staleSince: 0, waitTold: false };

const statePath = (agents: string): string => join(agents, STATE_FILE);

function readState(agents: string): Record<string, unknown> {
  const raw = readJson<unknown>(statePath(agents), null);
  return isRecord(raw) ? raw : {};
}

const writeState = (agents: string, patch: Record<string, unknown>): void => {
  writeJson(statePath(agents), { ...readState(agents), ...patch });
};

export const autostartEnabled = (agents = agentsDir()): boolean => readState(agents).autostart !== false;

export function setAutostart(enabled: boolean, agents = agentsDir()): void {
  writeState(agents, { autostart: enabled });
}

function startedVersion(agents = agentsDir()): string | null {
  const version = readState(agents).version;
  return typeof version === 'string' ? version : null;
}

const tmuxOf = (deps: SessionDeps): string => deps.tmux ?? tmuxBin();

const tmuxLimits = (deps: SessionDeps, timeoutMs = TMUX_MS): RunLimits => ({ timeoutMs: deps.tmuxWaitMs ?? timeoutMs, outputMax: TMUX_OUTPUT_MAX });

async function tmuxOk(deps: SessionDeps, args: string[]): Promise<boolean> {
  try {
    return (await runCommand(asAgent(tmuxOf(deps), args), 'tmux', tmuxLimits(deps))).status === 0;
  } catch (err) {
    if (err instanceof AgentTimeout) log.warn({ err: errMsg(err), command: args[0] }, 'claude-session: tmux did not answer in time');
    else log.debug({ err: errMsg(err), command: args[0] }, 'claude-session: tmux could not run');
    return false;
  }
}

export const sessionRunning = (deps: SessionDeps = {}): Promise<boolean> => tmuxOk(deps, ['has-session', '-t', SESSION_NAME]);

export const tmuxServerUp = (deps: SessionDeps = {}): Promise<boolean> => tmuxOk(deps, ['list-sessions']);

export function metroCli(args: string[], fixed?: string[]): string[] {
  const bin = process.env.METRO_CLI_BIN?.trim() ?? '';
  const runtime = agentUser() === null ? process.execPath : 'node';
  const base = fixed ?? (bin === '' ? ['metro', ...args] : [runtime, bin, ...args]);
  const env = Object.entries(sessionEnv()).map(([k, v]) => `${k}=${v}`);
  return env.length === 0 || fixed !== undefined ? base : ['env', ...env, ...base];
}

const sessionHome = (deps: SessionDeps): string => deps.home ?? claudeHome() ?? homedir();

export async function assertSessionStopped(deps: SessionDeps = {}): Promise<void> {
  if (await sessionLive(deps)) throw new ApiError('The session is running. Let it finish its work, stop it, then change its permissions or prompt and start it again.', 409);
}

export function prepareRunnerStore(): Promise<void> {
  const [bin = 'metro', ...args] = metroCli(['agent', '--prepare']);
  return new Promise<void>((resolve, reject) => {
    const child = spawn(...asAgentSession(bin, args), { stdio: ['ignore', 'ignore', 'pipe'], cwd: '/', timeout: PREPARE_MS });
    let said = '';
    child.stderr.on('data', (chunk: Buffer) => {
      said = (said + chunk.toString('utf8')).slice(-2000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`metro agent --prepare failed: ${said.trim() || `exit ${String(code)}`}`));
    });
  });
}

const NO_MODEL = "the organization routes this agent to no model yet: choose one on the organization's Gateway page";

function credentialReady(deps: SessionDeps): string | null {
  try {
    const primary = primaryRoute((deps.model ?? (() => effectiveSetup()))());
    return primary === null ? NO_MODEL : setupNotReady(primary);
  } catch (err) {
    return `the model setup is not readable (${errMsg(err)})`;
  }
}

const sessionUserMissing = (deps: SessionDeps): boolean => deps.metro === undefined && agentUserMissing();

const ROOT_REFUSED = 'Metro runs as root; reinstall it as the metro user';

export async function sessionBlocked(deps: SessionDeps = {}): Promise<string | null> {
  if (runningAsRoot()) return ROOT_REFUSED;
  const held = sessionHold();
  if (held !== null) return held;
  if (listAgentFiles(deps.agents ?? agentsDir()).length === 0) return 'no agent on this machine yet';
  return launchBlocked(deps);
}

async function launchBlocked(deps: SessionDeps): Promise<string | null> {
  if (sessionUserMissing(deps))
    return 'Claude Code runs as the user agent here, and that user is not ready yet; see the log';
  if (!(await tmuxOk(deps, ['-V']))) return 'tmux is not installed on this machine';
  return credentialReady(deps);
}

function recordStart(deps: SessionDeps, now: number, run: { error?: Error; status: number | null; stderr: string }): void {
  memory.lastStartedAt = now;
  if (run.error !== undefined || run.status !== 0) {
    memory.lastError = run.error === undefined ? `tmux new-session exited ${String(run.status)}: ${run.stderr.trim()}` : errMsg(run.error);
    log.warn({ err: memory.lastError }, 'claude-session: tmux could not start');
    return;
  }
  memory.lastError = null;
  writeState(deps.agents ?? agentsDir(), { version: deps.version ?? METRO_VERSION });
}

async function tmuxLaunch(deps: SessionDeps, args: string[]): Promise<[string, string[]]> {
  const launch = asAgentSession(tmuxOf(deps), args);
  return deps.tmux === undefined && !(await tmuxServerUp(deps)) ? inSessionScope(launch) : launch;
}

async function launched(deps: SessionDeps, launch: [string, string[]]): Promise<{ error?: Error; status: number | null; stderr: string }> {
  try {
    return await runCommand(launch, 'tmux', tmuxLimits(deps, LAUNCH_MS));
  } catch (err) {
    return { error: err instanceof Error ? err : new Error(errMsg(err)), status: null, stderr: '' };
  }
}

let queue: Promise<unknown> = Promise.resolve();

function serial<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.then(
    () => null,
    () => null,
  );
  return next;
}

async function start(deps: SessionDeps): Promise<SessionStatus> {
  const status = await sessionStatus(deps);
  if (status.running) return status;
  if (status.blocked !== null) throw new ApiError(`Cannot start the session: ${status.blocked}`, 409);
  syncAgentView(undefined, deps.agents);
  const home = sessionHome(deps);
  const now = (deps.now ?? Date.now)();
  const [command = 'metro', ...args] = metroCli(['agent'], deps.metro);
  const tmuxArgs = ['new-session', '-d', '-s', SESSION_NAME, '-c', home, '-x', '200', '-y', '50', command, ...args];
  recordStart(deps, now, await launched(deps, await tmuxLaunch(deps, tmuxArgs)));
  if (memory.lastError === null) log.info({ home, command: [command, ...args].join(' ') }, 'claude-session: started the Agent SDK runner in tmux');
  return sessionStatus(deps);
}

async function stop(deps: SessionDeps, cancelActive: boolean): Promise<SessionStatus> {
  if (!(await stopSdkRunner(sessionHome(deps), cancelActive))) await tmuxOk(deps, ['kill-session', '-t', SESSION_NAME]);
  return sessionStatus(deps);
}

export const startSession = (deps: SessionDeps = {}): Promise<SessionStatus> => serial(() => start(deps));

export const stopSession = (deps: SessionDeps = {}, cancelActive = false): Promise<SessionStatus> => serial(() => stop(deps, cancelActive));

export const runnerAlive = (deps: SessionDeps = {}): boolean => sdkAlive(readAgentActivity(sessionHome(deps)));

export const sessionBusy = (deps: SessionDeps = {}): boolean => agentBusy(readAgentActivity(sessionHome(deps)));

export const sessionLive = async (deps: SessionDeps = {}): Promise<boolean> => (await sessionRunning(deps)) || runnerAlive(deps);

export async function sessionSnapshot(deps: SessionDeps = {}): Promise<SessionSnapshot> {
  const activity = readAgentActivity(sessionHome(deps));
  return {
    running: sdkAlive(activity) || (await sessionRunning(deps)),
    activity,
    lastStartedAt: memory.lastStartedAt === null ? null : new Date(memory.lastStartedAt).toISOString(),
  };
}

export async function sessionStatus(deps: SessionDeps = {}): Promise<SessionStatus> {
  return {
    name: SESSION_NAME,
    ...(await sessionSnapshot(deps)),
    autostart: autostartEnabled(deps.agents ?? agentsDir()),
    blocked: await sessionBlocked(deps),
    lastError: memory.lastError,
  };
}

function strike(now: number): boolean {
  if (memory.lastStartedAt !== null && now - memory.lastStartedAt < STRIKE_WINDOW_MS) memory.strikes += 1;
  else memory.strikes = 1;
  if (memory.strikes < MAX_STRIKES) return false;
  memory.pausedUntil = now + PAUSE_MS;
  memory.strikes = 0;
  log.warn({ pauseMinutes: PAUSE_MS / 60_000 }, 'claude-session: the session keeps exiting right after starting; not restarting it for a while');
  return true;
}

export type Ensured = 'started' | 'restarted' | 'running' | 'waiting' | 'blocked' | 'off' | 'paused';

export function agentBusy(activity: RunnerActivity | null): boolean {
  if (!sdkAlive(activity)) return false;
  if (activity.workers > 0 || activity.pending > 0 || activity.approvals > 0) return true;
  if (BUSY_PHASES.has(activity.mainPhase)) return true;
  return activity.callState !== undefined && LIVE_CALL.has(activity.callState);
}

function waitsForWork(deps: SessionDeps, r: Resolved): boolean {
  if (memory.staleVersion !== r.version) {
    memory.staleVersion = r.version;
    memory.staleSince = r.now;
    memory.waitTold = false;
  }
  if (r.now - memory.staleSince >= UPDATE_WAIT_MS) return false;
  if (!agentBusy(readAgentActivity(sessionHome(deps)))) return false;
  if (!memory.waitTold) {
    memory.waitTold = true;
    log.info({ was: startedVersion(r.agents), now: r.version, waitHoursAtMost: UPDATE_WAIT_MS / 3_600_000 }, 'claude-session: the agent is working; the session restarts for the update once it is idle');
  }
  return true;
}

async function holdsBack(deps: SessionDeps, now: number): Promise<Ensured | null> {
  if (now < memory.pausedUntil) return 'paused';
  if ((await sessionBlocked(deps)) !== null) return 'blocked';
  return strike(now) ? 'paused' : null;
}

interface Resolved {
  now: number;
  agents: string;
  version: string;
}

type Situation = 'running' | 'stale' | 'absent';

const resolved = (deps: SessionDeps): Resolved => ({
  now: (deps.now ?? Date.now)(),
  agents: deps.agents ?? agentsDir(),
  version: deps.version ?? METRO_VERSION,
});

async function situation(deps: SessionDeps, r: Resolved): Promise<Situation> {
  if (!(await sessionRunning(deps))) return 'absent';
  return startedVersion(r.agents) === r.version ? 'running' : 'stale';
}

async function leftAlone(deps: SessionDeps, r: Resolved, found: Situation): Promise<Ensured | null> {
  if (found === 'running' || (found === 'absent' && (await sessionLive(deps)))) return 'running';
  if (found === 'stale' && waitsForWork(deps, r)) return 'waiting';
  return null;
}

async function ensure(deps: SessionDeps): Promise<Ensured> {
  const r = resolved(deps);
  if (!autostartEnabled(r.agents)) return 'off';
  const found = await situation(deps, r);
  const alone = await leftAlone(deps, r, found);
  if (alone !== null) return alone;
  const held = await holdsBack(deps, r.now);
  if (held !== null) return held;
  if (found === 'stale') {
    log.info({ was: startedVersion(r.agents), now: r.version }, 'claude-session: restarting the session an older metro started, so the new hooks and flags load');
    await stop(deps, false);
  }
  await start(deps);
  return found === 'stale' ? 'restarted' : 'started';
}

export const ensureSession = (deps: SessionDeps = {}): Promise<Ensured> => serial(() => ensure(deps));

let watcher: ReturnType<typeof setInterval> | null = null;

export type BeforeCheck = (deps: SessionDeps) => Promise<void>;

async function checkOnce(deps: SessionDeps): Promise<void> {
  try {
    const outcome = await ensureSession(deps);
    if (outcome === 'started' || outcome === 'restarted') log.info({ outcome }, 'claude-session: the Agent SDK runner is up');
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'claude-session: check failed');
  }
}

async function checkAfter(deps: SessionDeps, before: BeforeCheck | undefined): Promise<void> {
  try {
    await before?.(deps);
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'claude-session: the step before the check failed');
  }
  await checkOnce(deps);
}

export function watchSession(deps: SessionDeps = {}, everyMs = WATCH_MS, before?: BeforeCheck): void {
  if (watcher !== null) return;
  let busy = false;
  const tick = (): void => {
    if (busy) return;
    busy = true;
    checkAfter(deps, before)
      .finally(() => {
        busy = false;
      })
      .catch((err: unknown) => {
        log.warn({ err: errMsg(err) }, 'claude-session: check failed');
      });
  };
  watcher = setInterval(tick, everyMs);
  watcher.unref();
  setTimeout(tick, 1_000).unref();
}

export function unwatchSession(): void {
  if (watcher !== null) clearInterval(watcher);
  watcher = null;
}
