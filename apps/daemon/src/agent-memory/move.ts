import { realpathSync } from 'node:fs';
import { errMsg, log } from '@metro-labs/core/log';
import type { MemoryApi } from './api.js';
import type { MemoryCopy } from './copy.js';
import { heldFolder, oldMemoryFolders } from './old-memory.js';
import { readMoveRecord, writeMoveRecord, type MoveRecord } from './state.js';

const IMPORT_MS = 10 * 60_000;
const LEFT_BEHIND = 'agent-memory: this server still keeps notes in its old memory folder, which never moved to Metro, so Metro imports nothing and does not set its memory up; the server needs Metro beta.350, which moves that folder, or Metro support';

export interface MoveDeps {
  agents: string;
  claude: string;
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

const homeProject = (home: string): string => realHome(home).replace(/[^A-Za-z0-9]/g, '-');

export class MemoryMove {
  private record: MoveRecord;
  private importedAt = Number.NEGATIVE_INFINITY;
  private holding: string | null = null;
  readonly home: string;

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

  held(): boolean {
    return !this.record.moved && this.holding !== null;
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

  private async oldMemoryLeft(): Promise<boolean> {
    if (this.record.moved) return false;
    let held: string | null;
    try {
      held = await heldFolder(await oldMemoryFolders(this.deps.claude, this.deps.home, this.home));
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'agent-memory: the old memory folder could not be checked, so Metro does not set the memory up yet; it checks again later');
      return true;
    }
    if (held !== null && this.holding !== held) log.warn({ folder: held }, LEFT_BEHIND);
    this.holding = held;
    return held !== null;
  }

  async settle(): Promise<void> {
    if (this.deps.copy.apiMoved === true) {
      this.flip();
      return;
    }
    if (this.deps.copy.apiMoved !== false || this.now() < this.importedAt + IMPORT_MS) return;
    this.importedAt = this.now();
    if (await this.oldMemoryLeft()) return;
    try {
      const answer = await this.deps.api.importNotes(this.deps.copy.disk());
      log.info({ imported: answer.imported, refused: answer.refused.length }, 'agent-memory: api.metro.box kept no memory for this agent yet, so the copy was imported');
      if ((await this.deps.copy.sync()).moved) this.flip();
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'agent-memory: the copy could not be imported; it is tried again later');
    }
  }
}
