import { lstatSync, readdirSync, unlinkSync } from 'node:fs';
import { errMsg, log } from '@metro-labs/core/log';

export const codeOf = (err: unknown): unknown => (err instanceof Error && 'code' in err ? err.code : undefined);

export function leftoverNames(dir: string, match: (name: string) => boolean, failed: string): string[] {
  try {
    return readdirSync(dir).filter(match);
  } catch (err) {
    if (codeOf(err) !== 'ENOENT') log.warn({ err: errMsg(err), dir }, failed);
    return [];
  }
}

export function removeLeftoverFile(path: string, notRegular: string, failed: string): boolean {
  try {
    if (!lstatSync(path).isFile()) {
      log.warn({ path }, notRegular);
      return false;
    }
    unlinkSync(path);
    return true;
  } catch (err) {
    if (codeOf(err) !== 'ENOENT') log.warn({ err: errMsg(err), path }, failed);
    return false;
  }
}
