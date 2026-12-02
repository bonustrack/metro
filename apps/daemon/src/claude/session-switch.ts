import { log } from '@metro-labs/core/log';
import { sessionBusy, sessionLive, stopSession, UPDATE_WAIT_MS, type SessionDeps } from './session.js';
import { holdSessions, MEMORY_MOVING, releaseSessions } from './session-hold.js';

const STOP_WAIT_MS = 60_000;
const POLL_MS = 500;

export interface SessionSwitch {
  wanted(live: boolean): boolean;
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

async function switchStopped(deps: SessionDeps, sw: SessionSwitch, live: boolean, clock: SwitchClock): Promise<void> {
  if (live) {
    log.info('claude-session: stopping the session so the agent memory moves to Metro');
    stopSession(deps);
    if (!(await stopped(deps, clock))) {
      log.warn('claude-session: the session did not stop in time, so the memory moves later');
      return;
    }
  }
  await sw.run();
  resetSwitchWait();
}

export async function switchStep(deps: SessionDeps, sw: SessionSwitch | null, clock: SwitchClock = {}): Promise<void> {
  if (sw === null) return;
  const live = sessionLive(deps);
  if (!sw.wanted(live)) {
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
}
