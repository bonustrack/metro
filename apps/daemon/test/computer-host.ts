import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jobArgs, shellArgs, type ComputerHost } from '../src/computer/host.ts';
import type { ComputerResult } from '../src/computer/media.ts';
import { runBounded } from '../src/computer/run.ts';

export const freshHome = (): string => realpathSync(mkdtempSync(join(tmpdir(), 'metro-computer-')));

export const localHost = (home: string): ComputerHost => ({
  home,
  shell: (command, place, timeoutMs, out, err) => runBounded(['/usr/bin/env', [`HOME=${home}`, ...shellArgs(command, place)]], { timeoutMs, graceMs: 200, out, err }),
  job: (command, dir) => ['/usr/bin/env', [`HOME=${home}`, ...jobArgs(command, dir)]],
  script: (script, args, out, err, input) => runBounded(['/bin/sh', ['-c', script, 'metro', ...args]], { timeoutMs: 10_000, graceMs: 200, out, err, ...(input === undefined ? {} : { input }) }),
});

export const textOf = (result: ComputerResult): string => result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');

export const runsAsRoot = process.getuid?.() === 0;
