import { realpathSync } from 'node:fs';
import { errMsg, log } from '@metro-labs/core/log';
import type { MemoryApi } from './api.js';
import type { MemoryCopy } from './copy.js';
import { readMoveRecord, writeMoveRecord, type MoveRecord } from './state.js';

const IMPORT_MS = 10 * 60_000;

export interface MoveDeps {
  agents: string;
  home: string;
  api: MemoryApi;
  copy: MemoryCopy;
  now?: () => number;
  onMoved?: () => void;
}

function realHome(home: string): string {
  try {
    return realpathSync(home);
  } catch {
    return home;
  }
}

export const homeProject = (home: string): string => realHome(home).replace(/[^A-Za-z0-9]/g, '-');

export class MemoryMove {
  private record: MoveRecord;
  private importedAt = Number.NEGATIVE_INFINITY;
  private readonly home: string;

  constructor(private readonly deps: MoveDeps) {
    this.record = readMoveRecord(deps.agents);
    this.home = homeProject(deps.home);
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  moved(): boolean {
    return this.record.moved;
  }

  project(): string | null {
    return this.record.moved ? this.home : null;
  }

  folder(): string | null {
    return this.record.folder;
  }

  private flip(): void {
    if (this.record.moved) return;
    this.record = { ...this.record, moved: true, movedAt: this.now() };
    writeMoveRecord(this.deps.agents, this.record);
    log.info('agent-memory: the memory of this agent is kept by Metro');
    this.deps.onMoved?.();
  }

  async settle(): Promise<void> {
    if (this.deps.copy.apiMoved === true) {
      this.flip();
      return;
    }
    if (this.deps.copy.apiMoved !== false || this.now() < this.importedAt + IMPORT_MS) return;
    this.importedAt = this.now();
    try {
      const answer = await this.deps.api.importNotes(this.notes());
      log.info({ imported: answer.imported, refused: answer.refused.length }, 'agent-memory: api.metro.box kept no memory for this agent yet, so the copy was imported');
      if ((await this.deps.copy.sync()).moved) this.flip();
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'agent-memory: the copy could not be imported; it is tried again later');
    }
  }

  private notes(): { path: string; text: string }[] {
    return this.deps.copy.paths().flatMap((path) => {
      const text = this.deps.copy.textOf(path);
      return text === null ? [] : [{ path, text }];
    });
  }
}
