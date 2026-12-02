import { errMsg, log } from '@metro-labs/core/log';
import { sessionBusy, sessionLive, startSession, stopSession, UPDATE_WAIT_MS, type SessionDeps } from './session.js';
import { holdSessions, MEMORY_MOVING, releaseSessions } from './session-hold.js';

const STOP_WAIT_MS = 60_000;
const POLL_MS = 500;

export interface SessionSwitch {
  wanted(): boolean;
  claim(): boolean;
  run(): Promise<void>;
  release(): void;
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
  owed.session = false;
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
  while (sessionLive(deps)) {
    if (Date.now() >= until) return false;
    await pause(clock.pollMs ?? POLL_MS);
  }
  return true;
}

const owed = { session: false };

function startAgain(deps: SessionDeps): void {
  if (!owed.session || sessionLive(deps)) return;
  owed.session = false;
  try {
    startSession(deps);
    log.info('claude-session: the session the memory move stopped is started again');
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'claude-session: the session the memory move stopped could not start again');
  }
}

async function switchStopped(deps: SessionDeps, sw: SessionSwitch, live: boolean, clock: SwitchClock): Promise<void> {
  if (live) {
    log.info('claude-session: stopping the session so the agent memory moves to Metro');
    owed.session = true;
    stopSession(deps);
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
  startAgain(deps);
  if (sw === null) return;
  const live = sessionLive(deps);
  if (!sw.wanted()) {
    resetSwitchWait();
    return;
  }
  if (live && waitsForIdle(deps, (clock.now ?? Date.now)())) return;
  if (!sw.claim()) return;
  holdSessions(MEMORY_MOVING);
  try {
    await switchStopped(deps, sw, live, clock);
  } finally {
    releaseSessions();
    sw.release();
  }
  startAgain(deps);
}
