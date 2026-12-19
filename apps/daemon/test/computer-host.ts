import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BASH, shellScript, type ComputerHost } from '../src/computer/host.ts';
import type { ComputerResult } from '../src/computer/media.ts';
import { runBounded } from '../src/computer/run.ts';

export const freshHome = (): string => realpathSync(mkdtempSync(join(tmpdir(), 'metro-computer-')));

export const localHost = (home: string): ComputerHost => ({
  home,
  shell: (command, timeoutMs, out) => runBounded(['/usr/bin/env', [`HOME=${home}`, BASH, '-c', shellScript(command)]], { timeoutMs, graceMs: 200, out, err: out }),
  script: (script, args, out, err, input) => runBounded(['/bin/sh', ['-c', script, 'metro', ...args]], { timeoutMs: 10_000, graceMs: 200, out, err, ...(input === undefined ? {} : { input }) }),
});

export const textOf = (result: ComputerResult): string => result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');

export const runsAsRoot = process.getuid?.() === 0;
