import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.js';
import { configurePlatform, memoryKeyValue } from '../src/platform.js';
import { AGENT_NOTES, gatherAgentMemory, landAgentMemory, NOT_SET_UP, refusedNotesWords } from '../src/export/agent-memory.js';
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
let moved = true;
const texts = new Map<string, string>();

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const wire = (note: Note): Record<string, unknown> => ({ ...note, size: 1, updatedAt: 1, updatedBy: null, updatedKind: 'person' });

function read(path: string): Response {
  if (path.endsWith('/memory')) return json(200, moved ? { moved: true, notes: notes.map(wire), usage: null, notMoved: [] } : { moved: false });
  const note = notes.find((n) => path.endsWith(`/${n.id}`));
  return note === undefined ? json(404, { error: 'no such note' }) : json(200, { note: wire(note), text: note.deleted ? null : (texts.get(note.id) ?? ''), versions: [] });
}

function answer(method: string, path: string, body: Record<string, unknown> | null): Response {
  if (method === 'GET') return read(path);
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
  moved = true;
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    const path = new URL(url).pathname;
    seen.push({ method, path, body });
    return Promise.resolve(answer(method, path, body));
  }) as unknown as typeof fetch;
}

const HOME = '-home-agent';
const file = (name: string, text: string, project = AGENT_NOTES): { project: string; name: string; text: string } => ({ project, name, text });
const noHome = (): Promise<string | null> => Promise.reject(new Error('the box was asked'));
const home = (): Promise<string | null> => Promise.resolve(HOME);

describe('exporting the memory of an agent', () => {
  test("reads every live note from api.metro.box, never the box, under Metro's own mark", async () => {
    notes = [{ id: 'n0000000001', path: 'MEMORY.md', revision: 3, deleted: false }, { id: 'n0000000002', path: 'people/ada.md', revision: 1, deleted: false }, { id: 'n0000000003', path: 'gone.md', revision: 2, deleted: true }];
    texts.set('n0000000001', '- [Ada](people/ada.md)\n');
    texts.set('n0000000002', '# Ada\n');
    serve();
    expect(await gatherAgentMemory(AGENT)).toEqual([
      { project: AGENT_NOTES, name: 'MEMORY.md', text: '- [Ada](people/ada.md)\n', modifiedAt: '1970-01-01T00:00:00.001Z' },
      { project: AGENT_NOTES, name: 'people/ada.md', text: '# Ada\n', modifiedAt: '1970-01-01T00:00:00.001Z' },
    ]);
    expect(seen.every((s) => s.method === 'GET' && s.path.startsWith(`/api/agents/${AGENT}/memory`))).toBe(true);
    serve();
    moved = false;
    expect(await gatherAgentMemory(AGENT)).toEqual([]);
  });
});

describe('restoring memory into an agent', () => {
  test('append adds only what is missing, through api.metro.box, never through the box', async () => {
    notes = [{ id: 'n0000000001', path: 'MEMORY.md', revision: 3, deleted: false }];
    serve();
    const landed = await landAgentMemory(AGENT, [file('MEMORY.md', 'index'), file('people/ada.md', 'Ada')], 'append', noHome);
    expect(landed).toEqual({ written: 1, skipped: 1, refused: [] });
    expect(seen.every((s) => s.path.startsWith(`/api/agents/${AGENT}/memory`))).toBe(true);
    expect(seen.at(-1)).toMatchObject({ method: 'POST', body: { path: 'people/ada.md', text: 'Ada' } });
  });

  test('overwrite replaces a note at its current revision, makes the missing ones, and counts what Metro refuses', async () => {
    notes = [{ id: 'n0000000001', path: 'MEMORY.md', revision: 3, deleted: false }, { id: 'n0000000002', path: 'gone.md', revision: 2, deleted: true }];
    serve();
    const landed = await landAgentMemory(AGENT, [file('MEMORY.md', 'new index'), file('gone.md', 'back'), file('../x.md', 'no'), file('big.md', 'x'.repeat(30))], 'overwrite', noHome);
    expect(landed.written).toBe(2);
    expect(landed.refused).toEqual([
      { path: '../x.md', reason: 'A note path is up to 5 folders and a file name ending in .md.' },
      { path: 'big.md', reason: 'A note holds 1 MiB at most.' },
    ]);
    expect(seen.filter((s) => s.method === 'PUT').map((s) => s.body?.revision)).toEqual([3]);
    expect(refusedNotesWords(landed.refused)).toBe('Memory notes not imported: ../x.md (A note path is up to 5 folders and a file name ending in .md); big.md (A note holds 1 MiB at most).');
    expect(refusedNotesWords([])).toBeNull();
  });

  test("an older file: only the project the box names as the agent's lands; another project's notes are named as not imported, never mixed in", async () => {
    notes = [{ id: 'n0000000001', path: 'MEMORY.md', revision: 3, deleted: false }];
    serve();
    const landed = await landAgentMemory(AGENT, [file('MEMORY.md', 'the agent index', HOME), file('MEMORY.md', 'a worker project index', '-home-agent-work'), file('notes.md', 'work notes', '-home-agent-work')], 'overwrite', home);
    expect(landed.written).toBe(1);
    expect(seen.filter((s) => s.method !== 'GET').map((s) => s.body?.text)).toEqual(['the agent index']);
    expect(landed.refused.map((r) => r.path)).toEqual(['MEMORY.md', 'notes.md']);
    expect(landed.refused[0]?.reason).toContain('another Claude project (-home-agent-work)');
    serve();
    const unknown = await landAgentMemory(AGENT, [file('MEMORY.md', 'x', HOME)], 'overwrite', () => Promise.resolve(null));
    expect(unknown).toEqual({ written: 0, skipped: 0, refused: [{ path: 'MEMORY.md', reason: "The agent's server did not say which memory moved to Metro, so nothing was imported." }] });
    expect(seen.map((s) => s.method)).toEqual(['GET']);
  });

  test("an older file on a box that does not answer: Metro's own notes land, the others are named with the reason, nothing throws", async () => {
    notes = [];
    serve();
    const silent = (): Promise<string | null> => Promise.reject(new Error('Metro could not reach the server.'));
    const landed = await landAgentMemory(AGENT, [file('MEMORY.md', 'index'), file('people/ada.md', 'Ada', HOME)], 'overwrite', silent);
    expect(landed.written).toBe(1);
    expect(landed.refused).toEqual([{ path: 'people/ada.md', reason: "The agent's server did not answer (Metro could not reach the server), so Metro could not tell whether this note is the agent's and did not import it." }]);
  });

  test('api.metro.box not answering refuses every note with the reason instead of failing the import', async () => {
    serve();
    globalThis.fetch = (() => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch;
    const landed = await landAgentMemory(AGENT, [file('MEMORY.md', 'index')], 'overwrite', noHome);
    expect(landed.written).toBe(0);
    expect(landed.refused[0]?.reason).toMatch(/^Metro did not answer \(.+\), so no note was imported\.$/);
  });

  test('an agent whose memory Metro has not set up yet gets nothing, with one plain reason per note, and the box is never asked', async () => {
    notes = [];
    serve();
    moved = false;
    const landed = await landAgentMemory(AGENT, [file('MEMORY.md', 'index'), file('a.md', 'a', HOME)], 'overwrite', noHome);
    expect(landed).toEqual({ written: 0, skipped: 0, refused: [{ path: 'MEMORY.md', reason: NOT_SET_UP }, { path: 'a.md', reason: NOT_SET_UP }] });
    expect(seen.map((s) => s.method)).toEqual(['GET']);
    expect(await landAgentMemory(AGENT, [], 'overwrite', noHome)).toEqual({ written: 0, skipped: 0, refused: [] });
  });
});
