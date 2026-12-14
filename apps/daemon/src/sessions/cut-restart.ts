import { log } from '@metro-labs/core/log';

export const CUT_QUIET_MS = 2 * 60_000;
export const CUT_EVERY_MS = 60 * 60_000;

export interface MainCut {
  session: string;
  chunk: number;
  chunks: number;
}

export class CutRestart {
  private idleSince: number | null = null;
  private tried: string | null = null;
  private triedAt = -Infinity;

  constructor(private readonly due: () => MainCut | null) {}

  wanted(idle: string | null, now: number): boolean {
    if (idle === null) {
      this.idleSince = null;
      return false;
    }
    this.idleSince ??= now;
    if (now - this.idleSince < CUT_QUIET_MS || now - this.triedAt < CUT_EVERY_MS) return false;
    const cut = this.due();
    if (cut?.session !== idle || `${cut.session}:${String(cut.chunk)}` === this.tried) return false;
    this.tried = `${cut.session}:${String(cut.chunk)}`;
    this.triedAt = now;
    this.idleSince = null;
    log.info({ chunks: cut.chunks }, 'sessions: the agent is idle and Metro holds its main session up to the last compaction, so the session restarts and this server keeps only the part after it');
    return true;
  }
}
