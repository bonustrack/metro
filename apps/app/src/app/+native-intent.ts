import { isOpenPage, linkHash } from '../lib/app-link.js';
import { pathOfHash } from '../lib/location.js';
import { goHash } from '../lib/nav.js';

interface SystemLink {
  path: string;
  initial: boolean;
}

export function redirectSystemPath({ path, initial }: SystemLink): string | null {
  const hash = linkHash(path);
  if (initial) return pathOfHash(hash ?? '#/');
  if (hash !== null && !isOpenPage(hash)) goHash(hash);
  return null;
}
