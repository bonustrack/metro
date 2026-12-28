import type { JobEnd } from '@metro-labs/core/chat-job';
import { Jobs } from './jobs.js';

export type ComputerMode = 'base' | 'codex';

export function computerModeOf(header: string | undefined): ComputerMode | null {
  const value = (header ?? '').trim().toLowerCase();
  if (value === '') return null;
  return value === 'codex' ? 'codex' : 'base';
}

const DIR_MAX = 4096;

export class ComputerSession {
  private folder: string | null = null;
  readonly jobs: Jobs;
  private readonly over = new AbortController();

  constructor(readonly mode: ComputerMode = 'base', ended?: (job: JobEnd) => void) {
    this.jobs = new Jobs(Date.now, ended);
  }

  dirIn(home: string): string {
    return this.folder ?? home;
  }

  moveTo(dir: string): void {
    if (dir.startsWith('/') && dir.length <= DIR_MAX && !dir.includes('\n') && !dir.includes('\0')) this.folder = dir;
  }

  stopFor(cancel?: AbortSignal): AbortSignal {
    return cancel === undefined ? this.over.signal : AbortSignal.any([this.over.signal, cancel]);
  }

  close(): void {
    this.over.abort();
    this.jobs.stopAll();
  }
}

export const computerFor = (mode: ComputerMode | null | undefined, ended?: (job: JobEnd) => void): ComputerSession | undefined =>
  mode === null || mode === undefined ? undefined : new ComputerSession(mode, ended);
