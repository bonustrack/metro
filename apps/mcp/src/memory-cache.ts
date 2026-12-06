import type { Database } from '@metro-labs/connectors/db/database';
import { heldNotesSince, memoryStatus, type HeldNoteRow, type MemoryStatus } from '@metro-labs/connectors/db/memory';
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

const keyOf = (owner: string, agent: string): string => `${owner}\n${agent}`;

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

  notes(owner: string, agent: string): Promise<AgentNotes> {
    this.sweep();
    return this.loads.run(keyOf(owner, agent), () => this.fresh(owner, agent));
  }

  sweep(): void {
    const now = this.now();
    for (const [key, held] of this.held) if (now - held.usedAt >= this.limits.idleMs) this.drop(key, held);
  }

  private async fresh(owner: string, agent: string): Promise<AgentNotes> {
    const key = keyOf(owner, agent);
    const status = await memoryStatus(this.db(), owner, agent);
    const before = this.held.get(key);
    let notes: AgentNotes = before ?? (await this.read(owner, agent, null));
    if (before !== undefined && (before.seq < status.seq || !matches(before, status))) {
      notes = await this.read(owner, agent, before);
      if (!matches(notes, status)) notes = await this.read(owner, agent, null);
    }
    this.keep(key, notes);
    return notes;
  }

  private async read(owner: string, agent: string, base: AgentNotes | null): Promise<AgentNotes> {
    const rows = await heldNotesSince(this.db(), owner, agent, base?.seq ?? 0);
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
    const text = openContent(this.keys, { owner: row.owner, agent: row.agent, note: row.id }, row.revision, row.content).toString('utf8');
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
