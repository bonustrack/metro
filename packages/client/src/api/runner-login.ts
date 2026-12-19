import { daemonBase } from '../auth/daemon.js';
import { isRecord, str, unexpected } from '../read.js';
import { call, json } from './client.js';

export const RUNNER_LOGIN_SINCE = '0.1.0-beta.403';

const GOOGLE_SIGN_IN_RE = /^https:\/\/accounts\.google\.com\/\S*$/;

export interface RunnerLogin {
  signedIn: boolean;
  waiting: boolean;
}

const loginUrl = (): string => `${daemonBase()}/api/runner/login`;

function toRunnerLogin(body: unknown): RunnerLogin {
  if (!isRecord(body) || typeof body.signedIn !== 'boolean') throw unexpected();
  return { signedIn: body.signedIn, waiting: body.waiting === true };
}

export const fetchRunnerLogin = async (): Promise<RunnerLogin> => toRunnerLogin(await call({ method: 'GET', base: loginUrl() }));

export async function startRunnerLogin(): Promise<string> {
  const body = await call({ method: 'POST', base: loginUrl() });
  const url = str(isRecord(body) ? body.url : null);
  if (!GOOGLE_SIGN_IN_RE.test(url)) throw new Error('Metro did not answer a Google sign-in address.');
  return url;
}

export async function finishRunnerLogin(code: string): Promise<boolean> {
  const body = await call({ method: 'POST', base: loginUrl(), path: '/code', ...json({ code: code.trim() }) });
  return isRecord(body) && body.signedIn === true;
}

export async function signOutRunner(): Promise<void> {
  await call({ method: 'DELETE', base: loginUrl() });
}
