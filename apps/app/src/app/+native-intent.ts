import { isOpenPage, linkHash } from '../lib/app-link.js';
import { pathOfHash } from '../lib/location.js';
import { askMessage } from '../lib/message-link.js';
import { goHash } from '../lib/nav.js';

interface SystemLink {
  path: string;
  initial: boolean;
}

export function redirectSystemPath({ path, initial }: SystemLink): string | null {
  const hash = linkHash(path);
  if (initial) return pathOfHash(hash ?? '#/');
  if (hash === null) return null;
  if (isOpenPage(hash)) askMessage(hash);
  else goHash(hash);
  return null;
}
