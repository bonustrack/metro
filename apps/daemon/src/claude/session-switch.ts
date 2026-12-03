import { errMsg, log } from '@metro-labs/core/log';
import { sessionBusy, sessionLive, startSession, stopSession, UPDATE_WAIT_MS, type SessionDeps } from './session.js';
import { holdSessions, MEMORY_MOVING, releaseSessions } from './session-hold.js';

const STOP_WAIT_MS = 60_000;
const OWED_MS = 10 * 60_000;
const POLL_MS = 500;

export interface SessionSwitch {
  wanted(): boolean;
  claim(): Promise<boolean>;
  run(): Promise<void>;
  release(): Promise<void>;
}

export interface SwitchClock {
  now?: () => number;
  stopWaitMs?: number;
  pollMs?: number;
}

const waiting = { since: null as number | null, told: false };

export function resetSwitchWait(): void {
  waiting.since = null;
  waiting.told = false;
}

export function forgetOwedStart(): void {
  owed.at = null;
}

function waitsForIdle(deps: SessionDeps, now: number): boolean {
  waiting.since ??= now;
  if (now - waiting.since >= UPDATE_WAIT_MS) return false;
  if (!sessionBusy(deps)) return false;
  if (!waiting.told) {
    waiting.told = true;
    log.info({ waitHoursAtMost: UPDATE_WAIT_MS / 3_600_000 }, 'claude-session: the agent is working; the session restarts to move its memory to Metro once it is idle');
  }
  return true;
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function stopped(deps: SessionDeps, clock: SwitchClock): Promise<boolean> {
  const until = Date.now() + (clock.stopWaitMs ?? STOP_WAIT_MS);
  while (await sessionLive(deps)) {
    if (Date.now() >= until) return false;
    await pause(clock.pollMs ?? POLL_MS);
  }
  return true;
}

const owed = { at: null as number | null };

async function startAgain(deps: SessionDeps, now: number): Promise<void> {
  if (owed.at === null) return;
  if (now - owed.at > OWED_MS) {
    owed.at = null;
    return;
  }
  if (await sessionLive(deps)) return;
  owed.at = null;
  try {
    await startSession(deps);
    log.info('claude-session: the session the memory move stopped is started again');
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'claude-session: the session the memory move stopped could not start again');
  }
}

async function switchStopped(deps: SessionDeps, sw: SessionSwitch, live: boolean, clock: SwitchClock): Promise<void> {
  if (live) {
    log.info('claude-session: stopping the session so the agent memory moves to Metro');
    owed.at = (clock.now ?? Date.now)();
    await stopSession(deps);
    if (!(await stopped(deps, clock))) {
      log.warn('claude-session: the session did not stop in time, so the memory moves later');
      return;
    }
  }
  try {
    await sw.run();
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'claude-session: the memory move failed');
  }
  resetSwitchWait();
}

export async function switchStep(deps: SessionDeps, sw: SessionSwitch | null, clock: SwitchClock = {}): Promise<void> {
  const now = (clock.now ?? Date.now)();
  await startAgain(deps, now);
  if (sw === null) return;
  const live = await sessionLive(deps);
  if (!sw.wanted()) {
    resetSwitchWait();
    return;
  }
  if (live && waitsForIdle(deps, now)) return;
  holdSessions(MEMORY_MOVING);
  if (!(await sw.claim())) {
    releaseSessions();
    return;
  }
  try {
    await switchStopped(deps, sw, live, clock);
  } finally {
    releaseSessions();
    await sw.release();
  }
  await startAgain(deps, (clock.now ?? Date.now)());
}
