import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { METRO_VERSION } from '@metro-labs/core/version';
import { watchRestartRequest } from '../src/server/restart-request.ts';

const dirs: string[] = [];
const stops: (() => void)[] = [];
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function watched(busy: () => boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'metro-restart-'));
  dirs.push(dir);
  const seen = { restarts: 0, file: join(dir, 'restart-when-quiet') };
  stops.push(watchRestartRequest(dir, { restart: () => { seen.restarts += 1; }, busy, stepMs: 20 }, 10));
  return seen;
}

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('metro update --restart, seen by the daemon', () => {
  test('the request is taken at once, and metro restarts once, when nothing runs any more', async () => {
    let working = true;
    const seen = watched(() => working);
    writeFileSync(seen.file, '0.1.0-beta.9999');
    await wait(120);
    expect(existsSync(seen.file)).toBe(false);
    expect(seen.restarts).toBe(0);
    working = false;
    await wait(120);
    expect(seen.restarts).toBe(1);
  });

  test('a request for the version that runs restarts nothing', async () => {
    const seen = watched(() => false);
    writeFileSync(seen.file, METRO_VERSION);
    await wait(120);
    expect(existsSync(seen.file)).toBe(false);
    expect(seen.restarts).toBe(0);
  });
});
