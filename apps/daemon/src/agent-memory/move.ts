import { existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { isMemoryPath } from '@metro-labs/core/memory-path';
import { removeAsAgent } from '../agent-user/agent-async.js';
import { MetroApiRefusal } from '../connectors/metro-api.js';
import type { MemoryApi } from './api.js';
import type { MemoryCopy } from './copy.js';
import { sha256Of } from './home.js';
import { backupBytes, importEntries, importOrder, oldFolderOf, putAway, readOld, removeAsides, snapshotOld, TooLarge, utf8, walkBackup, walkOld, within, type OldFile, type OldFolder } from './old-folder.js';
import type { TreeEntry } from '../agent-user/agent-tree.js';
import { readMoveRecord, writeMoveRecord, type ImportAnswer, type MoveRecord, type Refusal } from './state.js';

const BACKOFF_MS = 30 * 60_000;
const BACKOFF_MAX_MS = 6 * 60 * 60_000;
const REPAIR_MS = 10 * 60_000;
const TRIES_MAX = 5;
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
  private finishError: string | null = null;
  private busy = false;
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

  folder(): string | null {
    return this.record.folder;
  }

  private save(record: MoveRecord): void {
    writeMoveRecord(this.deps.agents, record);
    this.record = record;
  }

  wanted(): boolean {
    if (this.record.moved || this.stuck || this.failures >= TRIES_MAX || this.deps.api.enrolled() === null) return false;
    const answered = this.deps.copy.answeredAt;
    if (answered === null) return false;
    if (this.failedAt === null) return true;
    return answered > this.failedAt && this.now() >= this.failedAt + Math.min(BACKOFF_MAX_MS, BACKOFF_MS * 2 ** (this.failures - 1));
  }

  private async snapshot(folder: OldFolder): Promise<OldFile[]> {
    if (this.record.snapshotAt !== null) return walkBackup(this.deps.backup);
    if (existsSync(this.deps.backup)) renameSync(this.deps.backup, `${this.deps.backup}-${String(this.now())}`);
    const { walk } = await snapshotOld(folder.path, this.deps.backup);
    if (walk.links > 0) log.info({ links: walk.links }, 'agent-memory: links in the memory folder are left out of the move');
    this.save({ ...this.record, snapshotAt: this.now(), folder: folder.path, project: folder.project, removable: folder.removable });
    const removed = removeAsides(this.deps.backup);
    if (removed > 0) log.info({ removed }, 'agent-memory: older copies of the memory folder were removed, the newest is kept');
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
    const walk = await walkOld(folder);
    const read = await readOld(folder, walk.files);
    const still = new Set(walk.entries.map((entry) => entry.path));
    for (const file of snapshot) if (!still.has(file.path) && isMemoryPath(file.path)) await this.forget(file.path);
    for (const file of walk.files.sort(importOrder)) {
      const bytes = read.get(file.path);
      if (bytes === undefined) continue;
      if (backupBytes(this.deps.backup, file.path)?.equals(bytes) === true) continue;
      const refusal = await this.push(file, bytes);
      if (refusal !== null) refused.push(refusal);
    }
    this.deps.copy.save();
    return refused;
  }

  private async exclusive<T>(idle: T, work: () => Promise<T>): Promise<T> {
    if (this.busy) return idle;
    this.busy = true;
    try {
      return await work();
    } finally {
      this.busy = false;
    }
  }

  run(): Promise<boolean> {
    return this.exclusive(false, () => this.attempt());
  }

  private async attempt(): Promise<boolean> {
    try {
      const folder = await oldFolderOf(this.deps.claude, this.deps.home);
      const files = await this.snapshot(folder);
      const answer = await this.deps.api.importNotes(importEntries(this.deps.backup, files));
      this.save({ ...this.record, answer });
      await this.loaded();
      const refusedAfter = await this.reconcile(this.record.folder ?? folder.path, files);
      const report = await this.deps.copy.sync();
      if (!report.matches) throw new Error('the copy does not match the memory on api.metro.box yet');
      this.save({ ...this.record, moved: true, movedAt: this.now(), refusedAfter });
      log.info({ imported: answer.imported, refused: answer.refused.length + refusedAfter.length }, 'agent-memory: the memory of this agent moved to Metro');
      this.deps.onMoved?.();
      await this.cleanup();
      return true;
    } catch (err) {
      this.failedAt = this.now();
      this.failures += 1;
      this.stuck = err instanceof TooLarge;
      log.warn({ err: errMsg(err), failures: this.failures }, 'agent-memory: the memory did not move to Metro, so the agent keeps its memory folder and the move is tried again later');
      return false;
    }
  }

  private movedNote(entry: TreeEntry, hashes: ReadonlyMap<string, string>): boolean {
    return entry.kind === 'file' && hashes.has(entry.path) && this.deps.copy.noteAt(entry.path)?.sha256 === hashes.get(entry.path);
  }

  private async putAwayLeft(folder: string): Promise<{ kept: number; odd: number }> {
    const { walk, hashes } = await snapshotOld(folder, this.deps.backup);
    const odd = walk.entries.filter((entry) => entry.kind === 'odd').length;
    const moved = walk.entries.filter((entry) => this.movedNote(entry, hashes));
    const left = walk.entries.filter((entry) => entry.kind !== 'dir' && entry.kind !== 'odd' && !this.movedNote(entry, hashes));
    const kept = await putAway(folder, left, join(this.deps.home, NOT_MOVED_FOLDER));
    if (odd === 0) await removeAsAgent([folder], true);
    else await removeAsAgent(moved.map((entry) => within(folder, entry.path)), false);
    return { kept, odd };
  }

  finish(): Promise<void> {
    return this.exclusive(undefined, () => this.cleanup());
  }

  private async cleanup(): Promise<void> {
    const { moved, cleaned, folder, removable } = this.record;
    if (!moved || cleaned) return;
    try {
      if (folder !== null && removable) {
        const { kept, odd } = await this.putAwayLeft(folder);
        if (odd > 0) log.warn({ left: odd }, 'agent-memory: files whose names Metro cannot use stay in the old memory folder, which is kept for them');
        log.info({ notMoved: kept }, "agent-memory: the old memory folder was kept in Metro's folder, and what did not move went to memory-not-moved");
      }
      this.save({ ...this.record, cleaned: true });
    } catch (err) {
      const message = errMsg(err);
      if (this.finishError !== message) log.warn({ err: message }, 'agent-memory: the old memory folder could not be put away yet; it is tried again later');
      this.finishError = message;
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
