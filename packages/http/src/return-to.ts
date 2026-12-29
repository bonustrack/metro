const LOCAL = new Set(['localhost', '127.0.0.1']);

const APP_RETURNS: ReadonlySet<string> = new Set(['metro://auth', 'metro-dev://auth']);

export const isAppReturn = (returnTo: string): boolean => APP_RETURNS.has(returnTo);

function parsed(returnTo: string): URL | null {
  try {
    return new URL(returnTo);
  } catch {
    return null;
  }
}

const isLocal = (url: URL): boolean => (url.protocol === 'http:' || url.protocol === 'https:') && LOCAL.has(url.hostname);

const plainHttps = (url: URL): boolean => url.protocol === 'https:' && url.username === '' && url.password === '' && url.port === '';

export function validateReturnTo(returnTo: string): boolean {
  const url = parsed(returnTo);
  if (url === null) return false;
  if (isLocal(url)) return true;
  return plainHttps(url) && url.hostname === 'metro.box';
}
