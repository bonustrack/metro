import { HttpError } from '@metro-labs/client/api/client';
import { RUNNER_LOGIN_SINCE, type RunnerLogin } from '@metro-labs/client/api/runner-login';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import { queryError } from './queries.js';

export type RunnerLoginView =
  | { kind: 'hidden' }
  | { kind: 'loading' }
  | { kind: 'signed-in' }
  | { kind: 'signed-out'; waiting: boolean }
  | { kind: 'no-runner' }
  | { kind: 'failed'; error: Error };

interface FinishFailure {
  ended: boolean;
  message: string;
}

const AGAIN = 'Sign in with Google again.';
const BAD_CODE = 'This is not the code Google shows. Copy it again and paste it here.';
const NOTHING_WAITS = `This sign-in is over. ${AGAIN}`;
const FINISH_FAILED = 'Could not finish the Google sign-in.';

export const NOT_SIGNED_IN = `Google did not sign the runner in. ${AGAIN}`;

const answered = (err: unknown, status: number): err is HttpError => err instanceof HttpError && err.status === status;

const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`);

export const runnerLoginAllowed = (status: ServerStatus | undefined): boolean => status !== undefined && !olderThan(status.version, RUNNER_LOGIN_SINCE);

export function runnerLoginView(status: ServerStatus | undefined, login: RunnerLogin | undefined, error: Error | null): RunnerLoginView {
  if (status === undefined) return { kind: 'loading' };
  if (!runnerLoginAllowed(status)) return { kind: 'hidden' };
  if (answered(error, 409)) return { kind: 'no-runner' };
  if (error !== null) return { kind: 'failed', error };
  if (login === undefined) return { kind: 'loading' };
  return login.signedIn ? { kind: 'signed-in' } : { kind: 'signed-out', waiting: login.waiting };
}

export function finishFailure(err: unknown): FinishFailure {
  if (answered(err, 400)) return { ended: false, message: BAD_CODE };
  if (answered(err, 409)) return { ended: true, message: NOTHING_WAITS };
  if (answered(err, 502)) return { ended: true, message: `${sentence(err.message)} ${AGAIN}` };
  return { ended: false, message: queryError(err, FINISH_FAILED) };
}
