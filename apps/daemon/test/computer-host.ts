import { existsSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { jobArgs, shellArgs, type ComputerHost } from '../src/computer/host.ts';
import type { ComputerResult } from '../src/computer/media.ts';
import { runBounded } from '../src/computer/run.ts';

export const freshHome = (): string => realpathSync(mkdtempSync(join(tmpdir(), 'metro-computer-')));

export const SYSTEM_PATH = '/usr/bin:/bin';

export const localHost = (home: string, path = SYSTEM_PATH): ComputerHost => ({
  home,
  shell: (command, place, timeoutMs, out, err, stop) => runBounded(['/usr/bin/env', [`HOME=${home}`, ...shellArgs(command, place)]], { timeoutMs, graceMs: 200, out, err, stop }),
  job: (command, dir) => ['/usr/bin/env', [`HOME=${home}`, ...jobArgs(command, dir)]],
  script: (script, args, out, err, input) =>
    runBounded(['/usr/bin/env', ['-i', `HOME=${home}`, `PATH=${path}`, 'LC_ALL=C', '/bin/sh', '-c', script, 'metro', ...args]], {
      timeoutMs: 10_000,
      graceMs: 200,
      out,
      err,
      ...(input === undefined ? {} : { input }),
    }),
});

export const textOf = (result: ComputerResult): string => result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');

export const runsAsRoot = process.getuid?.() === 0;

function bundledRipgrep(): string | null {
  const sdk = createRequire(join(import.meta.dir, '../../../packages/sdk-runner/package.json')).resolve('@anthropic-ai/claude-agent-sdk/package.json');
  for (const name of [`${process.platform}-${process.arch}`, `${process.platform}-${process.arch}-musl`]) {
    try {
      const claude = join(dirname(createRequire(sdk).resolve(`@anthropic-ai/claude-agent-sdk-${name}/package.json`)), 'claude');
      if (existsSync(claude)) return claude;
    } catch {
      continue;
    }
  }
  return null;
}

export function ripgrepDir(scratch: string): string | null {
  const found = Bun.which('rg');
  if (found !== null) return dirname(found);
  const claude = bundledRipgrep();
  if (claude === null) return null;
  symlinkSync(claude, join(scratch, 'rg'));
  return scratch;
}
