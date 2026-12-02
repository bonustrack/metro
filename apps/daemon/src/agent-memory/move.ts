import { existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { isMemoryPath } from '@metro-labs/core/memory-path';
import { removeHome } from '../agent-user/home-fs.js';
import { MetroApiRefusal } from '../connectors/metro-api.js';
import type { MemoryApi } from './api.js';
import type { MemoryCopy } from './copy.js';
import { sha256Of } from './home.js';
import { backupBytes, importEntries, importOrder, keepNotMoved, oldFolderOf, readOld, snapshotOld, TooLarge, utf8, walkBackup, walkOld, type OldFile, type OldFolder } from './old-folder.js';
import { readMoveRecord, writeMoveRecord, type ImportAnswer, type MoveRecord, type Refusal } from './state.js';

const BACKOFF_MS = 30 * 60_000;
const BACKOFF_MAX_MS = 6 * 60 * 60_000;
const REPAIR_MS = 10 * 60_000;
const RESTARTS_MAX = 5;
export const NOT_MOVED_FOLDER = 'memory-not-moved';
const NOT_A_NOTE = 'This is not a note path Metro keeps.';
const NOT_TEXT = 'This note is not text.';

export interface MoveDeps {
  agents: string;
  claude: string;
  home: string;
  backup: string;
  api: MemoryApi;
  copy: MemoryCopy;
  now?: () => number;
  onMoved?: () => void;
}

const refusalOf = (file: OldFile, reason: string): Refusal => ({ path: file.path, size: file.size, reason });

const refusedByApi = (err: unknown): boolean =>
  err instanceof MetroApiRefusal && err.upstreamStatus >= 400 && err.upstreamStatus < 500 && ![401, 409, 429].includes(err.upstreamStatus);

const stale = (err: unknown): boolean => err instanceof MetroApiRefusal && err.upstreamStatus === 409;

export class MemoryMove {
  private record: MoveRecord;
  private failedAt: number | null = null;
  private failures = 0;
  private stuck = false;
  private repairedAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly deps: MoveDeps) {
    this.record = readMoveRecord(deps.agents);
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  moved(): boolean {
    return this.record.moved;
  }

  project(): string | null {
    return this.record.moved ? this.record.project : null;
  }

  answer(): ImportAnswer | null {
    return this.record.answer;
  }

  private save(record: MoveRecord): void {
    writeMoveRecord(this.deps.agents, record);
    this.record = record;
  }

  wanted(live: boolean): boolean {
    if (this.record.moved || this.stuck || this.deps.api.enrolled() === null) return false;
    if (live && this.failures >= RESTARTS_MAX) return false;
    const answered = this.deps.copy.answeredAt;
    if (answered === null) return false;
    if (this.failedAt === null) return true;
    if (answered <= this.failedAt) return false;
    return !live || this.now() >= this.failedAt + Math.min(BACKOFF_MAX_MS, BACKOFF_MS * 2 ** (this.failures - 1));
  }

  private snapshot(folder: OldFolder): OldFile[] {
    if (this.record.snapshotAt !== null) return walkBackup(this.deps.backup);
    if (existsSync(this.deps.backup)) renameSync(this.deps.backup, `${this.deps.backup}-${String(this.now())}`);
    const walk = snapshotOld(folder.path, this.deps.backup);
    if (walk.links > 0) log.info({ links: walk.links }, 'agent-memory: links in the memory folder are left out of the move');
    this.save({ ...this.record, snapshotAt: this.now(), folder: folder.path, project: folder.project });
    return walk.files;
  }

  private async loaded(): Promise<void> {
    const report = await this.deps.copy.sync();
    if (!report.ok) throw new Error(this.deps.copy.error ?? 'api.metro.box did not answer');
    if (!report.moved) throw new Error('api.metro.box does not show the memory as moved yet');
  }

  private async change(path: string, action: 'write' | 'delete', body: Record<string, unknown>): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      const held = this.deps.copy.noteAt(path);
      if (action === 'delete' && held === null) return;
      try {
        this.deps.copy.apply(await this.deps.api.change(action, { path, ...body, ...(held === null ? {} : { revision: held.revision }) }, 'agent'));
        return;
      } catch (err) {
        if (!stale(err) || attempt > 0) throw err;
        await this.loaded();
      }
    }
  }

  private async forget(path: string): Promise<void> {
    try {
      await this.change(path, 'delete', {});
    } catch (err) {
      if (!refusedByApi(err)) throw err;
      log.warn({ err: errMsg(err) }, 'agent-memory: a note the agent deleted before the move could not be deleted on api.metro.box');
    }
  }

  private async push(file: OldFile, bytes: Buffer): Promise<Refusal | null> {
    if (!isMemoryPath(file.path)) return refusalOf(file, NOT_A_NOTE);
    const text = utf8(bytes);
    if (text === null) return refusalOf(file, NOT_TEXT);
    if (this.deps.copy.noteAt(file.path)?.sha256 === sha256Of(bytes)) return null;
    try {
      await this.change(file.path, 'write', { text });
      return null;
    } catch (err) {
      if (refusedByApi(err)) return refusalOf(file, errMsg(err));
      throw err;
    }
  }

  private async reconcile(folder: string, snapshot: readonly OldFile[]): Promise<Refusal[]> {
    const refused: Refusal[] = [];
    const current = walkOld(folder).files.sort(importOrder);
    const still = new Set(current.map((file) => file.path));
    for (const file of snapshot) if (!still.has(file.path) && isMemoryPath(file.path)) await this.forget(file.path);
    for (const file of current) {
      const bytes = readOld(folder, file);
      if (backupBytes(this.deps.backup, file.path)?.equals(bytes) === true) continue;
      const refusal = await this.push(file, bytes);
      if (refusal !== null) refused.push(refusal);
    }
    this.deps.copy.save();
    return refused;
  }

  async run(): Promise<boolean> {
    try {
      const folder = oldFolderOf(this.deps.claude, this.deps.home);
      const files = this.snapshot(folder);
      const answer = await this.deps.api.importNotes(importEntries(this.deps.backup, files));
      this.save({ ...this.record, answer });
      await this.loaded();
      const refusedAfter = await this.reconcile(this.record.folder ?? folder.path, files);
      const report = await this.deps.copy.sync();
      if (!report.matches) throw new Error('the copy does not match the memory on api.metro.box yet');
      this.save({ ...this.record, moved: true, movedAt: this.now(), refusedAfter });
      log.info({ imported: answer.imported, refused: answer.refused.length + refusedAfter.length }, 'agent-memory: the memory of this agent moved to Metro');
      this.deps.onMoved?.();
      this.finish();
      return true;
    } catch (err) {
      this.failedAt = this.now();
      this.failures += 1;
      this.stuck = err instanceof TooLarge;
      log.warn({ err: errMsg(err), failures: this.failures }, 'agent-memory: the memory did not move to Metro, so the agent keeps its memory folder and the move is tried again later');
      return false;
    }
  }

  finish(): void {
    const { moved, cleaned, folder, project } = this.record;
    if (!moved || cleaned) return;
    try {
      if (folder !== null) {
        const known = new Set(snapshotOld(folder, this.deps.backup).files.map((file) => file.path));
        const notMoved = [...(this.record.answer?.refused ?? []), ...this.record.refusedAfter].map((refusal) => refusal.path);
        const kept = keepNotMoved(folder, notMoved, join(this.deps.home, NOT_MOVED_FOLDER), known);
        if (project !== null) removeHome(folder, true);
        log.info({ notMoved: kept, removed: project !== null }, 'agent-memory: the old memory folder was kept in Metro\'s folder and taken out of the agent\'s home');
      }
      this.save({ ...this.record, cleaned: true });
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'agent-memory: the old memory folder could not be put away yet; it is tried again later');
    }
  }

  async repair(): Promise<void> {
    if (!this.record.moved || this.deps.copy.apiMoved !== false || this.now() < this.repairedAt + REPAIR_MS) return;
    this.repairedAt = this.now();
    try {
      const notes = this.deps.copy.paths().flatMap((path) => {
        const text = this.deps.copy.textOf(path);
        return text === null ? [] : [{ path, text }];
      });
      const answer = await this.deps.api.importNotes(notes);
      log.info({ imported: answer.imported, refused: answer.refused.length }, 'agent-memory: api.metro.box had no memory for this agent, so the copy was imported again');
      await this.deps.copy.sync();
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'agent-memory: the copy could not be imported again; it is tried again later');
    }
  }
}
