import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { LoginError, type AgyLogin } from './agy-login.js';

const LOGIN_PATH = '/login';
const CODE_PATH = '/login/code';
const BODY_MAX = 16 * 1024;
const CODE_MAX = 2_048;
const CONTROL_RE = /\p{Cc}/u;
const BAD_CODE = `code must be the code Google showed: 1 to ${String(CODE_MAX)} characters, no control characters`;

export const isLoginPath = (path: string): boolean => path === LOGIN_PATH || path === CODE_PATH;

async function codeOf(req: Request): Promise<string> {
  const text = await req.text();
  if (text.length > BODY_MAX) throw new LoginError('the body is too large', 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new LoginError('the body must be JSON', 400);
  }
  const code = isRecord(body) ? body.code : undefined;
  if (typeof code !== 'string' || code.length === 0 || code.length > CODE_MAX || CONTROL_RE.test(code)) throw new LoginError(BAD_CODE, 400);
  return code;
}

async function answer(req: Request, path: string, login: AgyLogin): Promise<unknown> {
  const route = `${req.method} ${path}`;
  if (route === `GET ${LOGIN_PATH}`) return login.status();
  if (route === `POST ${LOGIN_PATH}`) return login.start();
  if (route === `DELETE ${LOGIN_PATH}`) return login.logout();
  if (route === `POST ${CODE_PATH}`) return login.code(await codeOf(req));
  throw new LoginError('method not allowed', 405);
}

export async function loginResponse(req: Request, path: string, login: AgyLogin): Promise<Response> {
  try {
    return Response.json(await answer(req, path, login));
  } catch (err) {
    if (err instanceof LoginError) return Response.json({ error: err.message }, { status: err.status });
    log.warn({ err: errMsg(err) }, 'runner: a Google sign-in request failed');
    return Response.json({ error: 'the sign-in request failed' }, { status: 500 });
  }
}
