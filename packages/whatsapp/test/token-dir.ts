import { afterEach, beforeEach, setSystemTime } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHistory, type History } from '../src/history.ts';

export const NOW = Date.parse('2026-10-05T12:00:00.000Z');

export function tokenDir(prefix: string, cleanup?: () => void | Promise<void>): { readonly dir: string } {
  let dir = '';
  let previous: string | undefined;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), prefix));
    previous = process.env.WHATSAPP_TOKEN_DIR;
    process.env.WHATSAPP_TOKEN_DIR = dir;
  });
  afterEach(async () => {
    await cleanup?.();
    if (previous === undefined) delete process.env.WHATSAPP_TOKEN_DIR;
    else process.env.WHATSAPP_TOKEN_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  return { get dir() { return dir; } };
}

export function historyFixture(prefix: string): { tokens: { readonly dir: string }; open: (accountId?: string) => History } {
  let histories: History[] = [];
  beforeEach(() => {
    setSystemTime(NOW);
    histories = [];
  });
  const tokens = tokenDir(prefix, () => { for (const history of histories) history.close(); });
  afterEach(() => { setSystemTime(); });
  return {
    tokens,
    open: (accountId = 'one') => {
      const history = createHistory(accountId);
      histories.push(history);
      return history;
    },
  };
}
