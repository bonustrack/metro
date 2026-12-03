import { errMsg, log } from '@metro-labs/core/log';
import { isMemoryPath } from '@metro-labs/core/memory-path';
import { memorySetHash } from '@metro-labs/core/memory-set';
import { agentKeyMissing } from '../connectors/metro-api.js';
import type { MemoryApi, SyncNote } from './api.js';
import { sha256Of, type CopyFolder } from './home.js';
import { readCopyState, writeCopyState, type CopyNote, type CopyState } from './state.js';

const SOON_MS = 10_000;

export interface CopyDeps {
  api: MemoryApi;
  folder: CopyFolder;
  agents: string;
}

export interface CopyReport {
  ok: boolean;
  moved: boolean;
  matches: boolean;
}

interface Pass {
  full: boolean;
  seen: Set<string>;
}

const FAILED: CopyReport = { ok: false, moved: false, matches: false };
const EMPTY_SET = memorySetHash([]);

export class MemoryCopy {
  private state: CopyState;
  private running: Promise<CopyReport> | null = null;
  private trailing: ReturnType<typeof setTimeout> | null = null;
  private pass: Pass | null = null;
  private checked = false;
  private keptEmpty = false;
  apiMoved: boolean | null = null;
  error: string | null = null;
  matches = false;

  constructor(private readonly deps: CopyDeps) {
    this.state = readCopyState(deps.agents);
  }

  get root(): string {
    return this.deps.folder.root;
  }

  liveSet(): string {
    return memorySetHash([...this.state.notes.values()].map((note) => ({ path: note.path, sha256: note.sha256 })));
  }

  noteAt(path: string): (CopyNote & { id: string }) | null {
    for (const [id, note] of this.state.notes) if (note.path === path) return { id, ...note };
    return null;
  }

  disk(): { path: string; text: string }[] {
    const notes: { path: string; text: string }[] = [];
    for (const [path, sha] of this.deps.folder.scan()) {
      const bytes = sha === '' || !isMemoryPath(path) ? null : this.deps.folder.read(path);
      if (bytes !== null) notes.push({ path, text: bytes.toString('utf8') });
    }
    return notes.sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  apply(note: SyncNote): void {
    this.pass?.seen.add(note.id);
    const held = this.state.notes.get(note.id);
    if (held !== undefined && held.revision > note.revision) return;
    if (note.deleted || note.sha256 === null || note.text === null) this.drop(note.id);
    else this.place(note.id, held, { path: note.path, revision: note.revision, sha256: note.sha256, size: note.size }, note.text);
  }

  private place(id: string, held: CopyNote | undefined, note: CopyNote, text: string): void {
    if (held !== undefined && held.path !== note.path) this.drop(id);
    for (const [other, kept] of this.state.notes) if (other !== id && kept.path === note.path) this.state.notes.delete(other);
    const disk = this.deps.folder.read(note.path);
    if ((disk === null || sha256Of(disk) !== note.sha256) && !this.deps.folder.write(note.path, Buffer.from(text, 'utf8')))
      log.warn({ note: id }, 'agent-memory: a note cannot be placed in the copy because a folder and a note share its path');
    this.state.notes.set(id, note);
  }

  forgetPath(path: string, keep: string): void {
    for (const [id, note] of this.state.notes) if (note.path === path && id !== keep) this.drop(id);
  }

  private drop(id: string): void {
    const held = this.state.notes.get(id);
    if (held === undefined) return;
    this.state.notes.delete(id);
    if ([...this.state.notes.values()].some((note) => note.path === held.path)) return;
    this.deps.folder.remove(held.path);
  }

  save(): void {
    writeCopyState(this.deps.agents, this.state);
  }

  sync(timeoutMs?: number): Promise<CopyReport> {
    this.running ??= this.run(timeoutMs).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private check(): void {
    if (this.checked) return;
    this.checked = true;
    const disk = this.deps.folder.scan();
    const intact = disk.size === this.state.notes.size && [...this.state.notes.values()].every((note) => disk.get(note.path) === note.sha256);
    if (!intact && this.state.seq > 0) {
      log.info('agent-memory: the copy on disk differs from what Metro wrote, so it is read again in full');
      this.state.seq = 0;
    }
  }

  private async run(timeoutMs: number | undefined): Promise<CopyReport> {
    if (this.deps.api.enrolled() === null) return FAILED;
    try {
      this.check();
      const full = this.state.seq === 0;
      let report = await this.page(full, timeoutMs);
      if (report.moved && !report.matches && !full) report = await this.page(true, timeoutMs);
      if (report.moved && !report.matches) log.warn('agent-memory: the copy still differs from the memory on api.metro.box after reading it in full; it is read again in a minute');
      if (this.error !== null) log.info('agent-memory: api.metro.box answers again');
      this.error = null;
      return report;
    } catch (err) {
      const message = errMsg(err);
      if (this.error !== message) log.warn({ err: message, kept: true, keyMissing: agentKeyMissing(err) }, 'agent-memory: the memory copy could not be brought up to date, so the box keeps the copy it has');
      this.error = message;
      return FAILED;
    } finally {
      this.pass = null;
    }
  }

  private async page(full: boolean, timeoutMs: number | undefined): Promise<CopyReport> {
    this.pass = { full, seen: new Set() };
    let have = full ? 0 : this.state.seq;
    for (;;) {
      const answer = await this.deps.api.sync(have, timeoutMs);
      this.apiMoved = answer.moved;
      if (!answer.moved) return { ok: true, moved: false, matches: false };
      for (const note of answer.notes) this.apply(note);
      have = answer.seq;
      this.state.seq = answer.seq;
      if (!answer.more) {
        if (full) this.settleFull(this.pass.seen, answer.set);
        this.save();
        this.matches = this.liveSet() === answer.set;
        return { ok: true, moved: answer.moved, matches: this.matches };
      }
      this.save();
    }
  }

  private settleFull(seen: ReadonlySet<string>, set: string): void {
    const unexpected = seen.size === 0 && set !== EMPTY_SET && (this.state.notes.size > 0 || this.deps.folder.scan().size > 0);
    if (!unexpected) {
      this.keptEmpty = false;
      this.dropUnseen(seen);
      return;
    }
    if (!this.keptEmpty) log.warn('agent-memory: api.metro.box answered no notes while its set says it keeps some, so the copy is kept as it is');
    this.keptEmpty = true;
  }

  private dropUnseen(seen: ReadonlySet<string>): void {
    for (const id of [...this.state.notes.keys()]) if (!seen.has(id)) this.drop(id);
    const keep = new Set([...this.state.notes.values()].map((note) => note.path));
    const removed = this.deps.folder.clear(keep);
    if (removed > 0) log.info({ removed }, 'agent-memory: files Metro did not write were removed from the copy');
  }

  soon(): void {
    if (this.trailing !== null) return;
    this.trailing = setTimeout(() => {
      this.trailing = null;
      this.tick();
    }, SOON_MS);
    this.trailing.unref();
  }

  private tick(): void {
    this.sync().catch((err: unknown) => {
      log.warn({ err: errMsg(err) }, 'agent-memory: the memory copy could not be read');
    });
  }

  stop(): void {
    if (this.trailing !== null) clearTimeout(this.trailing);
    this.trailing = null;
  }
}
