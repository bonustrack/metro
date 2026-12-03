import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isMemoryPath, MEMORY_INDEX } from '@metro-labs/core/memory-path';
import { memorySetHash } from '@metro-labs/core/memory-set';
import type { AgentKey } from '../src/connectors/agent-key.ts';
import type { MetroApi } from '../src/connectors/metro-api.ts';
import { AgentMemory } from '../src/agent-memory/agent-memory.ts';
import { enrolledKey, OWNER } from './org-models-fixture.ts';

const sha = (text: string): string => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export interface FakeNote {
  id: string;
  path: string;
  revision: number;
  deleted: boolean;
  text: string | null;
  seq: number;
  kind: string;
}

type Reply = { status: number; body: unknown } | 'drop';

class Refused extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export class FakeMemoryApi {
  readonly notes = new Map<string, FakeNote>();
  readonly asked: { name: string; body: Record<string, unknown> }[] = [];
  moved = false;
  imported: { imported: number; refused: { path: string; size: number; reason: string }[] } | null = null;
  fail: Reply | null = null;
  failOn: string | null = null;
  pageBytes = 8 * 1024 * 1024;
  noteBytes = 1024 * 1024;
  private seq = 0;
  private serial = 0;
  readonly api: MetroApi = { base: 'https://api.metro.box', fetch: (url, init) => this.fetch(url, init), now: () => Date.now() };

  live(): FakeNote[] {
    return [...this.notes.values()].filter((note) => !note.deleted);
  }

  set(): string {
    return memorySetHash(this.live().map((note) => ({ path: note.path, sha256: sha(note.text ?? '') })));
  }

  at(path: string): FakeNote | undefined {
    return [...this.notes.values()].find((note) => note.path === path);
  }

  private wire(note: FakeNote): Record<string, unknown> {
    const size = note.text === null ? 0 : Buffer.byteLength(note.text, 'utf8');
    return { id: note.id, path: note.path, revision: note.revision, deleted: note.deleted, size, sha256: note.text === null ? null : sha(note.text), text: note.text };
  }

  put(path: string, text: string | null, kind = 'agent'): FakeNote {
    this.seq += 1;
    const held = this.at(path);
    if (held !== undefined) {
      Object.assign(held, { revision: held.revision + 1, deleted: text === null, text, seq: this.seq, kind });
      return held;
    }
    this.serial += 1;
    const note: FakeNote = { id: `note${String(this.serial).padStart(7, '0')}`, path, revision: 1, deleted: text === null, text, seq: this.seq, kind };
    this.notes.set(note.id, note);
    return note;
  }

  private sync(body: Record<string, unknown>): unknown {
    const have = typeof body.have === 'number' ? body.have : 0;
    if (!this.moved) return { moved: false, set: memorySetHash([]), seq: have, more: false, notes: [] };
    const changes = [...this.notes.values()].filter((note) => (have === 0 ? !note.deleted : note.seq > have)).sort((a, b) => a.seq - b.seq);
    const picked: FakeNote[] = [];
    let bytes = 0;
    for (const note of changes) {
      const size = Buffer.byteLength(note.text ?? '', 'utf8');
      if (picked.length > 0 && bytes + size > this.pageBytes) break;
      picked.push(note);
      bytes += size;
    }
    return { moved: true, set: this.set(), seq: picked.at(-1)?.seq ?? have, more: picked.length < changes.length, notes: picked.map((note) => this.wire(note)) };
  }

  private live1(path: unknown): FakeNote {
    const note = typeof path === 'string' ? this.at(path) : undefined;
    if (note === undefined || note.deleted) throw new Refused(404, 'no such note');
    return note;
  }

  private stale(note: FakeNote, revision: unknown): void {
    if (typeof revision === 'number' && revision !== note.revision) throw new Refused(409, 'This note changed since you read it. Reload it and make your change again.');
  }

  private change(name: string, body: Record<string, unknown>): FakeNote {
    if (!this.moved) throw new Refused(409, "This agent's memory is still on its server. It moves to Metro when the server updates.");
    const kind = typeof body.kind === 'string' ? body.kind : 'agent';
    if (name === 'write') return this.write(body, kind);
    const note = this.live1(body.path);
    if (name === 'edit') {
      const count = (note.text ?? '').split(String(body.old)).length - 1;
      if (count === 0) throw new Refused(409, 'The text to replace is not in the note. Read the note again and copy the text exactly.');
      if (count > 1 && body.all !== true) throw new Refused(409, `The text to replace is in the note ${String(count)} times. Give more of the text around it, or set all to replace every one.`);
      return this.put(note.path, (note.text ?? '').split(String(body.old)).join(String(body.new)), kind);
    }
    this.stale(note, body.revision);
    if (name === 'delete') return this.put(note.path, null, kind);
    const to = String(body.to);
    const target = this.at(to);
    if (target !== undefined && !target.deleted) throw new Refused(409, 'Another note already has that path.');
    if (target !== undefined) {
      const text = note.text;
      this.put(note.path, null, kind);
      return this.put(to, text, kind);
    }
    this.seq += 1;
    Object.assign(note, { path: to, revision: note.revision + 1, seq: this.seq, kind });
    return note;
  }

  private write(body: Record<string, unknown>, kind: string): FakeNote {
    const path = String(body.path);
    if (!isMemoryPath(path)) throw new Refused(400, 'A note path is up to 5 folders and a file name ending in .md.');
    if (Buffer.byteLength(String(body.text), 'utf8') > this.noteBytes) throw new Refused(413, 'A note holds 1 MiB at most.');
    const held = this.at(path);
    if (body.revision === undefined && held !== undefined && !held.deleted) throw new Refused(409, 'A note already has this path. Read it and change it instead.');
    if (held !== undefined) this.stale(held, body.revision);
    return this.put(path, String(body.text), kind);
  }

  private import(body: Record<string, unknown>): unknown {
    if (this.imported !== null) return this.imported;
    const entries = (body.notes as { path: string; text?: string; size?: number }[]).slice().sort((a, b) => (a.path === MEMORY_INDEX ? -1 : b.path === MEMORY_INDEX ? 1 : a.path < b.path ? -1 : 1));
    const refused: { path: string; size: number; reason: string }[] = [];
    let imported = 0;
    for (const entry of entries) {
      const size = entry.text === undefined ? (entry.size ?? 0) : Buffer.byteLength(entry.text, 'utf8');
      const reason = !isMemoryPath(entry.path) ? 'This is not a note path Metro keeps.' : size > this.noteBytes ? 'This note is over 1 MiB.' : entry.text === undefined ? 'The server did not send its text.' : null;
      if (reason !== null) refused.push({ path: entry.path, size, reason });
      else {
        this.put(entry.path, entry.text ?? '', 'import');
        imported += 1;
      }
    }
    this.moved = true;
    this.imported = { imported, refused };
    return this.imported;
  }

  private answer(name: string, body: Record<string, unknown>): unknown {
    if (name === 'sync') return this.sync(body);
    if (name === 'import') return this.import(body);
    return { note: this.wire(this.change(name, body)) };
  }

  private fetch(url: string, init: RequestInit): Promise<Response> {
    const name = new URL(url).pathname.replace('/api/agents/memory/', '');
    const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
    this.asked.push({ name, body });
    const failing = this.fail !== null && (this.failOn === null || this.failOn === name);
    if (failing && this.fail === 'drop') return Promise.reject(new Error('dropped'));
    if (failing && this.fail !== null && this.fail !== 'drop') return Promise.resolve(json(this.fail.status, this.fail.body));
    try {
      return Promise.resolve(json(200, this.answer(name, body)));
    } catch (err) {
      if (err instanceof Refused) return Promise.resolve(json(err.status, { error: err.message }));
      throw err;
    }
  }
}

export interface MemoryBox {
  dir: string;
  agents: string;
  claude: string;
  home: string;
  memoryHome: string;
  backup: string;
  oldFolder: string;
}

export function memoryBox(): MemoryBox {
  const dir = mkdtempSync(join(tmpdir(), 'metro-agent-memory-'));
  const home = join(dir, 'home');
  const claude = join(home, '.claude');
  mkdirSync(join(dir, 'agents'), { recursive: true });
  mkdirSync(claude, { recursive: true });
  return { dir, agents: join(dir, 'agents'), claude, home, memoryHome: join(dir, 'metro', 'memory'), backup: join(dir, 'metro-dot', 'memory-before-move'), oldFolder: join(claude, 'projects', realpathSync(home).replace(/[^A-Za-z0-9]/g, '-'), 'memory') };
}

export function oldNote(box: MemoryBox, path: string, text: string | Buffer): void {
  const file = join(box.oldFolder, ...path.split('/'));
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text);
}

export const KEY: AgentKey = enrolledKey();

export interface MemoryOptions {
  key?: AgentKey | null;
  chats?: () => number;
  onMoved?: () => void;
  now?: () => number;
}

export function memoryFor(box: MemoryBox, api: FakeMemoryApi, options: MemoryOptions = {}): AgentMemory {
  return new AgentMemory({
    owner: () => OWNER,
    key: () => (options.key === undefined ? KEY : options.key),
    api: api.api,
    agents: box.agents,
    claude: box.claude,
    home: box.home,
    memoryHome: box.memoryHome,
    backup: box.backup,
    chatsRunning: options.chats ?? (() => 0),
    spacingMs: 0,
    ...(options.onMoved === undefined ? {} : { onMoved: options.onMoved }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}
