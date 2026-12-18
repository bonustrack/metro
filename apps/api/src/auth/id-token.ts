import { jwsOf, jwsSignedBy, type Jws } from '@metro-labs/http/user-token';
import { SignInRefused, type Claims, type OAuthProvider } from './providers.js';

const SKEW_S = 60;

const unreadable = (): SignInRefused => new SignInRefused('failed', 'the sign-in token is not readable');

const audienceHolds = (aud: unknown, clientId: string): boolean => aud === clientId || (Array.isArray(aud) && aud.includes(clientId));

const seconds = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

function checkTimes(claims: Claims, now: number): void {
  const exp = seconds(claims.exp);
  if (exp === null || exp + SKEW_S < now / 1000) throw new SignInRefused('failed', 'the sign-in token has expired');
  const nbf = seconds(claims.nbf);
  if (nbf !== null && nbf - SKEW_S > now / 1000) throw new SignInRefused('failed', 'the sign-in token is not valid yet');
}

function piecesOf(token: string): { jws: Jws; kid: string; claims: Claims } {
  const jws = jwsOf(token);
  if (jws === null || jws.extra) throw new SignInRefused('failed', 'the sign-in token is not a JWT');
  const { header, claims } = jws;
  if (header === null) throw unreadable();
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid === '') throw new SignInRefused('failed', 'the sign-in token is not signed with RS256 and a key id');
  if (claims === null) throw unreadable();
  return { jws, kid: header.kid, claims };
}

export async function verifyIdToken(provider: OAuthProvider, token: string, nonce: string, now: number): Promise<Claims> {
  const { jws, kid, claims } = piecesOf(token);
  const key = await provider.keys.keyFor(kid, now).catch(() => null);
  if (key === null) throw new SignInRefused('failed', 'the sign-in token is signed by an unknown key');
  if (!jwsSignedBy(jws, key)) throw new SignInRefused('failed', 'the sign-in token has a bad signature');
  if (!audienceHolds(claims.aud, provider.clientId)) throw new SignInRefused('failed', 'the sign-in token was made for another app');
  if (claims.nonce !== nonce) throw new SignInRefused('failed', 'the sign-in token belongs to another sign-in');
  checkTimes(claims, now);
  return claims;
}
