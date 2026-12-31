import { webPage } from '@metro-labs/core/public-host';

export const hostOf = (url: string): string => webPage(url)?.hostname ?? '';

export function mayLoad(url: string, top: boolean): boolean {
  if (/^about:(blank|srcdoc)$/.test(url)) return true;
  if (!top && /^(blob|data):/i.test(url)) return true;
  return webPage(url) !== null;
}

const PRIVATE = /([?&#;][^=&#]*(?:token|code|secret|session|auth|passw|signature|sig|key|otp|jwt)[^=&#]*=)[^&#]+/gi;

export function shortUrl(url: string): string {
  const safe = url.replace(PRIVATE, '$1…');
  return safe.length > 200 ? `${safe.slice(0, 200)}…` : safe;
}
