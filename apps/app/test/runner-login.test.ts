import { describe, expect, test } from 'bun:test';
import { AuthError, HttpError } from '@metro-labs/client/api/client';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { finishFailure, runnerLoginAllowed, runnerLoginView } from '../src/lib/runner-login.ts';

const status = (extra: Partial<ServerStatus> = {}): ServerStatus => ({ state: 'live', version: '0.1.0-beta.403', owner: null, ...extra });

describe("the machine page's Antigravity group", () => {
  test('a box older than beta.403 shows nothing of it; an unknown version never hides it', () => {
    expect(runnerLoginAllowed(status())).toBe(true);
    expect(runnerLoginAllowed(status({ version: '0.1.0-beta.410' }))).toBe(true);
    expect(runnerLoginAllowed(status({ version: null }))).toBe(true);
    expect(runnerLoginAllowed(status({ state: 'offline', version: null }))).toBe(true);
    expect(runnerLoginAllowed(status({ version: '0.1.0-beta.402' }))).toBe(false);
    expect(runnerLoginAllowed(undefined)).toBe(false);
    expect(runnerLoginView(status({ version: '0.1.0-beta.402' }), undefined, null)).toEqual({ kind: 'hidden' });
  });

  test('it waits for the version and then the status, never guessing a state before they answer', () => {
    expect(runnerLoginView(undefined, undefined, null)).toEqual({ kind: 'loading' });
    expect(runnerLoginView(undefined, { signedIn: true, waiting: false }, null)).toEqual({ kind: 'loading' });
    expect(runnerLoginView(status(), undefined, null)).toEqual({ kind: 'loading' });
  });

  test('each answer of the box is one state', () => {
    expect(runnerLoginView(status(), { signedIn: true, waiting: false }, null)).toEqual({ kind: 'signed-in' });
    expect(runnerLoginView(status(), { signedIn: false, waiting: false }, null)).toEqual({ kind: 'signed-out', waiting: false });
    expect(runnerLoginView(status(), { signedIn: false, waiting: true }, null)).toEqual({ kind: 'signed-out', waiting: true });
    expect(runnerLoginView(status(), undefined, new HttpError('This agent has no runner.', 409))).toEqual({ kind: 'no-runner' });
    const down = new HttpError('The runner did not answer.', 503);
    expect(runnerLoginView(status(), undefined, down)).toEqual({ kind: 'failed', error: down });
    expect(runnerLoginView(status(), { signedIn: true, waiting: false }, down)).toEqual({ kind: 'failed', error: down });
  });

  test('a bad code keeps the code field open; a sign-in that is over sends the admin back to Sign in with Google', () => {
    expect(finishFailure(new HttpError('A code is required.', 400))).toEqual({ ended: false, message: 'This is not the code Google shows. Copy it again and paste it here.' });
    expect(finishFailure(new HttpError('No sign-in waits.', 409))).toEqual({ ended: true, message: 'This sign-in is over. Sign in with Google again.' });
    expect(finishFailure(new HttpError('Google refused the code', 502))).toEqual({ ended: true, message: 'Google refused the code. Sign in with Google again.' });
    expect(finishFailure(new HttpError('Google refused the code.', 502)).message).toBe('Google refused the code. Sign in with Google again.');
    expect(finishFailure(new Error('Failed to reach Metro.'))).toEqual({ ended: false, message: 'Failed to reach Metro.' });
    expect(finishFailure(new AuthError('not signed in')).ended).toBe(false);
    expect(finishFailure('odd')).toEqual({ ended: false, message: 'Could not finish the Google sign-in.' });
  });
});
