import { publicHost } from '@metro-labs/core/public-host';
import { parseConnectorUrl, refused } from './connector-url.js';

function invalidText(raw: string): boolean {
  return raw.length > 2048 || /[\s\\#]/.test(raw) || /%(?![0-9a-f]{2})/i.test(raw);
}

export function parsePublicConnectorUrl(raw: unknown): URL {
  const invalid = (): never => { throw refused('An organization endpoint must be a public HTTPS URL without user information or a fragment.'); };
  if (typeof raw !== 'string' || invalidText(raw)) return invalid();
  const authority = /^https:\/\/([^/ ?#]+)/i.exec(raw)?.[1];
  if (authority === undefined || authority.includes('@')) return invalid();
  let url: URL;
  try { url = parseConnectorUrl(raw); } catch { return invalid(); }
  if (url.toString().length > 2048 || !publicHost(url.hostname.replace(/^\[|\]$/g, ''))) return invalid();
  return url;
}

const RESOURCE_REFUSED = 'The public OAuth resource must be a public HTTPS identifier without a query, user information or a fragment. Do not enter credentials.';

export function publicOAuthResource(raw: unknown): string {
  try {
    const url = parsePublicConnectorUrl(raw);
    if (typeof raw === 'string' && !raw.includes('?') && url.search === '') return raw;
  } catch {
    throw refused(RESOURCE_REFUSED);
  }
  throw refused(RESOURCE_REFUSED);
}

export function optionalOAuthResource(raw: unknown): string | undefined {
  return raw === undefined || raw === '' ? undefined : publicOAuthResource(raw);
}

export function boundOAuthResource(target: string, raw: unknown): string {
  const resource = publicOAuthResource(raw);
  const transport = parsePublicConnectorUrl(target);
  const url = new URL(resource);
  const path = url.pathname.replace(/\/$/, '');
  if (url.origin !== transport.origin || !(path === '' || transport.pathname === path || transport.pathname.startsWith(`${path}/`))) throw refused('The public OAuth resource does not identify this endpoint. Check the provider’s documented resource.');
  return resource;
}
