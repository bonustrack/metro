import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.js';
import { configurePlatform, memoryKeyValue } from '../src/platform.js';
import { applyMovedMemory, refusedNotesWords } from '../src/export/agent-memory.js';
import { installTestAccount } from './account-fixture.js';

const AGENT = 'emma0000001';
const realFetch = globalThis.fetch;

interface Note {
  id: string;
  path: string;
  revision: number;
  deleted: boolean;
}

interface Seen {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

let notes: Note[] = [];
let seen: Seen[] = [];

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const wire = (note: Note): Record<string, unknown> => ({ ...note, size: 1, updatedAt: 1, updatedBy: null, updatedKind: 'person' });

function answer(method: string, path: string, body: Record<string, unknown> | null): Response {
  if (method === 'GET') return json(200, { moved: true, notes: notes.map(wire), usage: null, notMoved: [] });
  if (body !== null && typeof body.text === 'string' && body.text.length > 20) return json(413, { error: 'A note holds 1 MiB at most.' });
  if (method === 'POST') {
    if (typeof body?.path !== 'string' || body.path.includes('..')) return json(400, { error: 'A note path is up to 5 folders and a file name ending in .md.' });
    const note = { id: `n${String(notes.length).padStart(10, '0')}`, path: body.path, revision: 1, deleted: false };
    notes.push(note);
    return json(200, { note: wire(note) });
  }
  const note = notes.find((n) => path.endsWith(`/${n.id}`));
  if (note === undefined) return json(404, { error: 'no such note' });
  if (body?.revision !== note.revision) return json(409, { error: 'This note changed since you read it. Reload it and make your change again.' });
  note.revision += 1;
  return json(200, { note: wire(note) });
}

beforeAll(() => {
  configurePlatform({ kv: memoryKeyValue() });
  installTestAccount();
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

afterAll(() => {
  clearAccount();
});

function serve(): void {
  seen = [];
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    const path = new URL(url).pathname;
    seen.push({ method, path, body });
    return Promise.resolve(answer(method, path, body));
  }) as unknown as typeof fetch;
}

const HOME = '-home-agent';
const file = (name: string, text: string, project = HOME): { project: string; name: string; text: string } => ({ project, name, text });

describe('restoring memory into an agent whose memory moved to Metro', () => {
  test('append adds only what is missing, through api.metro.box, never through the box', async () => {
    notes = [{ id: 'n0000000001', path: 'MEMORY.md', revision: 3, deleted: false }];
    serve();
    const landed = await applyMovedMemory(AGENT, [file('MEMORY.md', 'index'), file('people/ada.md', 'Ada')], 'append', HOME);
    expect(landed).toEqual({ written: 1, skipped: 1, refused: [] });
    expect(seen.every((s) => s.path.startsWith(`/api/agents/${AGENT}/memory`))).toBe(true);
    expect(seen.at(-1)).toMatchObject({ method: 'POST', body: { path: 'people/ada.md', text: 'Ada' } });
  });

  test('overwrite replaces a note at its current revision, makes the missing ones, and counts what Metro refuses', async () => {
    notes = [{ id: 'n0000000001', path: 'MEMORY.md', revision: 3, deleted: false }, { id: 'n0000000002', path: 'gone.md', revision: 2, deleted: true }];
    serve();
    const landed = await applyMovedMemory(AGENT, [file('MEMORY.md', 'new index'), file('gone.md', 'back'), file('../x.md', 'no'), file('big.md', 'x'.repeat(30))], 'overwrite', HOME);
    expect(landed.written).toBe(2);
    expect(landed.refused).toEqual([
      { path: '../x.md', reason: 'A note path is up to 5 folders and a file name ending in .md.' },
      { path: 'big.md', reason: 'A note holds 1 MiB at most.' },
    ]);
    expect(seen.filter((s) => s.method === 'PUT').map((s) => s.body?.revision)).toEqual([3]);
    expect(refusedNotesWords(landed.refused)).toBe('Memory notes not imported: ../x.md (A note path is up to 5 folders and a file name ending in .md); big.md (A note holds 1 MiB at most).');
    expect(refusedNotesWords([])).toBeNull();
  });

  test("only the memory of the project that moved lands; another project's notes are named as not imported, never mixed in", async () => {
    notes = [{ id: 'n0000000001', path: 'MEMORY.md', revision: 3, deleted: false }];
    serve();
    const landed = await applyMovedMemory(AGENT, [file('MEMORY.md', 'the agent index'), file('MEMORY.md', 'a worker project index', '-home-agent-work'), file('notes.md', 'work notes', '-home-agent-work')], 'overwrite', HOME);
    expect(landed.written).toBe(1);
    expect(seen.filter((s) => s.method !== 'GET').map((s) => s.body?.text)).toEqual(['the agent index']);
    expect(landed.refused.map((r) => r.path)).toEqual(['MEMORY.md', 'notes.md']);
    expect(landed.refused[0]?.reason).toContain('another Claude project (-home-agent-work)');
    serve();
    const unknown = await applyMovedMemory(AGENT, [file('MEMORY.md', 'x')], 'overwrite', null);
    expect(unknown).toEqual({ written: 0, skipped: 0, refused: [{ path: 'MEMORY.md', reason: "The agent's server did not say which memory moved to Metro, so nothing was imported." }] });
    expect(seen).toEqual([]);
  });
});
