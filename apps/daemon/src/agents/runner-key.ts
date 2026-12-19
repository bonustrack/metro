import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeSecure } from '@metro-labs/core/secure-fs';

export const RUNNER_KEY_FILE = 'runner-key';
const RUNNER_KEY_RE = /^mrk_[A-Za-z0-9_-]{43}$/;

export function readRunnerKey(dir: string): string | null {
  try {
    const text = readFileSync(join(dir, RUNNER_KEY_FILE), 'utf8').trim();
    return RUNNER_KEY_RE.test(text) ? text : null;
  } catch {
    return null;
  }
}

export function ensureRunnerKey(dir: string): string {
  const kept = readRunnerKey(dir);
  if (kept !== null) return kept;
  const key = `mrk_${randomBytes(32).toString('base64url')}`;
  writeSecure(join(dir, RUNNER_KEY_FILE), `${key}\n`);
  return key;
}
