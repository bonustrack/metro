import { RESERVED_SEGMENTS } from '@metro-labs/core/route-segments';
import { looksLikeHost } from '@metro-labs/client/auth/daemon';
import { splitOrganization } from '@metro-labs/client/auth/org-route';
import { location } from '@metro-labs/client/platform';

const LINK = /^[a-z][a-z0-9+.-]*:\/*([^?#]*)/i;
const PLAIN = /^(?!\.{1,2}$)[^%/\\\p{Cc}\p{Cs}]+$/u;
const HOME = '#/';

const NOT_PAGES = new Set(['auth', 'expo-development-client']);
const OLD_LINES = ['xmtp', 'telegram-bot', 'telegram', 'discord-bot', 'whatsapp', 'threema', 'webhook', 'outlook', 'gmail'];
const LINE_STARTS = new Set<string>([...OLD_LINES, 'connector', 'metro', 'claude', 'user', 'attachment']);

const namesHost = (first: string, second: string): boolean => looksLikeHost(first) || (!RESERVED_SEGMENTS.has(first) && looksLikeHost(second));

function partsOf(link: string): string[] {
  const address = LINK.exec(link)?.[1] ?? '';
  try {
    return address.split('/').filter((part) => part !== '').map(decodeURIComponent);
  } catch {
    return [];
  }
}

export function linkHash(link: string): string | null {
  const parts = partsOf(link);
  const [first = '', second = ''] = parts;
  if (NOT_PAGES.has(first)) return null;
  if (LINE_STARTS.has(first) || namesHost(first, second) || !parts.every((part) => PLAIN.test(part))) return HOME;
  return `${HOME}${parts.map(encodeURIComponent).join('/')}`;
}

export function isOpenPage(hash: string): boolean {
  const open = location().hash();
  return hash === open || hash === splitOrganization(open).rest;
}
