import { Jobs } from './jobs.js';

const DIR_MAX = 4096;

export class ComputerSession {
  private folder: string | null = null;
  readonly jobs = new Jobs();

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
