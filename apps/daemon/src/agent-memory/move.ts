import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { readJson, writeSecure } from '@metro-labs/core/secure-fs';
import type { MemoryApi } from './api.js';
import { heldFolder, oldMemoryFolders } from './old-memory.js';

const IMPORT_MS = 10 * 60_000;
const MOVE_FILE = 'memory-move.json';
const LEFT_BEHIND = 'agent-memory: this server still keeps notes in its old memory folder, which never moved to Metro, so Metro imports nothing and does not set its memory up; the server needs Metro beta.350, which moves that folder, or Metro support';

export interface MoveDeps {
  agents: string;
  claude: string;
  home: string;
  api: MemoryApi;
  now?: () => number;
  onMoved?: () => void;
}

interface MoveRecord {
  moved: boolean;
  movedAt: number | null;
  folder: string | null;
}

const NOT_MOVED: MoveRecord = { moved: false, movedAt: null, folder: null };

function readMoveRecord(agents: string): MoveRecord {
  const raw = readJson<unknown>(join(agents, MOVE_FILE), null);
  if (raw === null) return NOT_MOVED;
  if (!isRecord(raw) || raw.version !== 1) {
    log.warn('agent-memory: memory-move.json is unreadable, so the memory is set up again from api.metro.box');
    return NOT_MOVED;
  }
  const movedAt = typeof raw.movedAt === 'number' && Number.isInteger(raw.movedAt) && raw.movedAt >= 0 ? raw.movedAt : null;
  return { moved: raw.moved === true, movedAt, folder: typeof raw.folder === 'string' ? raw.folder : null };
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
  private triedAt = Number.NEGATIVE_INFINITY;
  private confirmed: string | null = null;
  private failure: string | null = null;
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
    writeSecure(join(this.deps.agents, MOVE_FILE), JSON.stringify({ version: 1, ...this.record }));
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
    const key = this.deps.api.enrolled();
    if (key === null || (this.record.moved && this.confirmed === key.keyId) || this.now() < this.triedAt + IMPORT_MS) return;
    this.triedAt = this.now();
    if (await this.oldMemoryLeft()) return;
    try {
      const answer = await this.deps.api.setUp();
      this.confirmed = key.keyId;
      this.triedAt = Number.NEGATIVE_INFINITY;
      this.failure = null;
      if (!this.record.moved) log.info({ imported: answer.imported, refused: answer.refused }, 'agent-memory: api.metro.box keeps the memory of this agent');
      this.flip();
    } catch (err) {
      const message = errMsg(err);
      if (this.failure !== message) log.warn({ err: message }, 'agent-memory: Metro could not check that api.metro.box keeps the memory of this agent; it tries again in ten minutes');
      this.failure = message;
    }
  }
}
