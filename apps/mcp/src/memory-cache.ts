import type { Database } from '@metro-labs/connectors/db/database';
import { heldNotesSince, memoryStatus, spaceIdOf, type HeldNoteRow, type MemorySpace, type MemoryStatus } from '@metro-labs/connectors/db/memory';
import { decodeNote } from '@metro-labs/connectors/memory-save';
import { openContent, type MemoryKeys } from '@metro-labs/connectors/memory-seal';
import { Flights } from './flights.js';

export interface CachedNote {
  id: string;
  path: string;
  revision: number;
  size: number;
  text: string;
}

export interface AgentNotes {
  seq: number;
  notes: ReadonlyMap<string, CachedNote>;
  bytes: number;
}

interface Held extends AgentNotes {
  usedAt: number;
}

export interface CacheLimits {
  bytes: number;
  idleMs: number;
}

const CACHE_LIMITS: CacheLimits = { bytes: 48_000_000, idleMs: 10 * 60_000 };

const keyOf = (owner: string, space: MemorySpace): string => `${owner}\n${space.kind}:${space.id}`;

const matches = (held: AgentNotes, status: MemoryStatus): boolean => held.notes.size === status.notes && held.bytes === status.bytes;

export class MemoryCache {
  private readonly held = new Map<string, Held>();
  private bytes = 0;
  private readonly loads = new Flights<AgentNotes>();

  constructor(
    private readonly db: () => Database,
    private readonly keys: MemoryKeys,
    private readonly now: () => number,
    private readonly limits: CacheLimits = CACHE_LIMITS,
  ) {}

  notes(owner: string, space: MemorySpace): Promise<AgentNotes> {
    this.sweep();
    return this.loads.run(keyOf(owner, space), () => this.fresh(owner, space));
  }

  sweep(): void {
    const now = this.now();
    for (const [key, held] of this.held) if (now - held.usedAt >= this.limits.idleMs) this.drop(key, held);
  }

  private async fresh(owner: string, space: MemorySpace): Promise<AgentNotes> {
    const key = keyOf(owner, space);
    const status = await memoryStatus(this.db(), owner, space);
    const before = this.held.get(key);
    let notes: AgentNotes = before ?? (await this.read(owner, space, null));
    if (before !== undefined && (before.seq < status.seq || !matches(before, status))) {
      notes = await this.read(owner, space, before);
      if (!matches(notes, status)) notes = await this.read(owner, space, null);
    }
    this.keep(key, notes);
    return notes;
  }

  private async read(owner: string, space: MemorySpace, base: AgentNotes | null): Promise<AgentNotes> {
    const rows = await heldNotesSince(this.db(), owner, space, base?.seq ?? 0);
    const notes = new Map(base?.notes ?? []);
    let seq = base?.seq ?? 0;
    for (const row of rows) {
      seq = Math.max(seq, row.seq);
      const note = this.cachedOf(row);
      if (note === null) notes.delete(row.id);
      else notes.set(row.id, note);
    }
    let bytes = 0;
    for (const note of notes.values()) bytes += note.size;
    return { seq, notes, bytes };
  }

  private cachedOf(row: HeldNoteRow): CachedNote | null {
    if (row.deleted || row.content === null) return null;
    const note = decodeNote(this.keys, row);
    const text = openContent(this.keys, { owner: row.owner, space: spaceIdOf(row), note: row.id }, row.revision, row.content).toString('utf8');
    return { id: row.id, path: note.path, revision: row.revision, size: row.size, text };
  }

  private keep(key: string, notes: AgentNotes): void {
    const before = this.held.get(key);
    if (before !== undefined) this.drop(key, before);
    this.held.set(key, { ...notes, usedAt: this.now() });
    this.bytes += notes.bytes;
    for (const [oldest, held] of this.held) {
      if (this.bytes <= this.limits.bytes || oldest === key) return;
      this.drop(oldest, held);
    }
  }

  private drop(key: string, held: Held): void {
    this.held.delete(key);
    this.bytes -= held.bytes;
  }
}
