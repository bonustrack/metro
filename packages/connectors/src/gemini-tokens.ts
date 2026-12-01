import { isRecord } from '@metro-labs/core/is-record';
import type { FetchLike } from '@metro-labs/core/stations/oauth';
import { asForm, grantOf, nonEmpty, tokenCall, type Grant } from './codex-tokens.js';
import type { GeminiSecret } from './model-secret.js';

const CLIENT_ID = '1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com';
const CLIENT_SECRET = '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';
const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
const WHO = 'Google';
const USERINFO_TIMEOUT_MS = 15_000;
const SCOPE = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/cclog',
  'https://www.googleapis.com/auth/experimentsandconfigs',
].join(' ');

export const GEMINI_REDIRECT = 'http://localhost:51121/oauth-callback';

export function geminiAuthorizeUrl(state: string, challenge: string, email: string | null): string {
  const query = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: GEMINI_REDIRECT,
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    ...(email === null ? {} : { login_hint: email }),
  });
  return `${AUTHORIZE_URL}?${query.toString()}`;
}

export async function exchangeGeminiCode(code: string, verifier: string, fetchImpl: FetchLike, now: number): Promise<Grant> {
  const fields = { client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: GEMINI_REDIRECT };
  return grantOf(await tokenCall(TOKEN_URL, asForm(fields), fetchImpl, WHO), '', now, WHO);
}

export async function refreshGemini(secret: GeminiSecret, fetchImpl: FetchLike, now: number): Promise<GeminiSecret> {
  const fields = { client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'refresh_token', refresh_token: secret.refreshToken };
  return { ...secret, ...grantOf(await tokenCall(TOKEN_URL, asForm(fields), fetchImpl, WHO), secret.refreshToken, now, WHO) };
}

export async function geminiEmail(accessToken: string, fetchImpl: FetchLike): Promise<string | null> {
  try {
    const res = await fetchImpl(USERINFO_URL, { headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(USERINFO_TIMEOUT_MS) });
    const body: unknown = await res.json().catch(() => null);
    return res.ok && isRecord(body) ? nonEmpty(body.email) : null;
  } catch {
    return null;
  }
}
