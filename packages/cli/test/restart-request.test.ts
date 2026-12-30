import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveStateDir } from '../src/control.ts';
import { restartWhenQuiet } from '../src/restart-request.ts';

const cache = process.env.XDG_CACHE_HOME;
let dir = '';
let daemon: ChildProcess | null = null;

function serving(): string {
  mkdirSync(serveStateDir(), { recursive: true });
  daemon = spawn('bash', ['-c', 'exec -a metro-serve sleep 30']);
  writeFileSync(join(serveStateDir(), '.tail-lock'), String(daemon.pid));
  return join(serveStateDir(), 'restart-when-quiet');
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-quiet-'));
  process.env.XDG_CACHE_HOME = dir;
});

afterEach(() => {
  daemon?.kill('SIGKILL');
  daemon = null;
  if (cache === undefined) delete process.env.XDG_CACHE_HOME;
  else process.env.XDG_CACHE_HOME = cache;
  rmSync(dir, { recursive: true, force: true });
});

describe('metro update --restart, on the command line', () => {
  test('with no daemon it asks nothing', async () => {
    expect(await restartWhenQuiet('0.1.0-beta.9', 200)).toBe(0);
    expect(existsSync(join(serveStateDir(), 'restart-when-quiet'))).toBe(false);
  });

  test('a daemon that takes the request reads the version it is to run', async () => {
    const file = serving();
    await new Promise((resolve) => setTimeout(resolve, 100));
    let asked = '';
    const timer = setInterval(() => {
      if (!existsSync(file)) return;
      asked = readFileSync(file, 'utf8');
      if (asked !== '') rmSync(file);
    }, 20);
    expect(await restartWhenQuiet('0.1.0-beta.9', 3_000)).toBe(0);
    clearInterval(timer);
    expect(asked).toBe('0.1.0-beta.9');
  });

  test('an older daemon that never takes it is an error, and the request does not stay behind', async () => {
    const file = serving();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await restartWhenQuiet('0.1.0-beta.9', 300)).toBe(1);
    expect(existsSync(file)).toBe(false);
  });
});
