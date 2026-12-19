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
  readonly jobs = new Jobs();

  constructor(readonly mode: ComputerMode = 'base') {}

  dirIn(home: string): string {
    return this.folder ?? home;
  }

  moveTo(dir: string): void {
    if (dir.startsWith('/') && dir.length <= DIR_MAX && !dir.includes('\n') && !dir.includes('\0')) this.folder = dir;
  }

  close(): void {
    this.jobs.stopAll();
  }
}

export const computerFor = (mode: ComputerMode | null | undefined): ComputerSession | undefined =>
  mode === null || mode === undefined ? undefined : new ComputerSession(mode);
