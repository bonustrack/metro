import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.js';
import { configurePlatform, memoryKeyValue } from '../src/platform.js';
import {
  createMemoryNote,
  deleteMemoryNote,
  fetchAgentMemory,
  fetchMemoryNote,
  fetchMemoryVersion,
  isStaleNote,
  moveMemoryNote,
  NOT_MOVED,
  NOT_SHARED,
  restoreMemoryVersion,
  saveMemoryNote,
  toAgentMemory,
  toMemoryNote,
  toMemoryNoteDetail,
  toMemoryVersionDetail,
} from '../src/api/agent-memory.js';
import { fetchMemoryUsage, fetchOrgMemoryUsage, toMemoryUsage, toOrgMemoryUsage } from '../src/api/memory-usage.js';
import { installTestAccount } from './account-fixture.js';

const API = 'https://api.metro.box/api';
const AGENT = 'emma0000001';
const ID = 'aB3-_xYz9Qw';
const realFetch = globalThis.fetch;

interface Seen {
  url: string;
  method: string | undefined;
  body: unknown;
}

let calls: Seen[] = [];

function serve(body: unknown, status = 200): void {
  calls = [];
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const raw = init?.body;
    calls.push({ url, method: init?.method, body: typeof raw === 'string' ? JSON.parse(raw) : raw });
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  }) as unknown as typeof fetch;
}

const NOTE = { id: ID, path: 'people/less.md', size: 23, revision: 2, updatedAt: 1_796_000_000_000, updatedBy: 'user_01A', updatedKind: 'person', deleted: false };
const USAGE = { notes: 2, notesLimit: 5000, bytes: 31, bytesLimit: 25_165_824, history: 8, historyLimit: 25_165_824 };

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

describe('reading agent memory', () => {
  test('a note keeps what it can and never trusts a shape', () => {
    expect(toMemoryNote(NOTE)).toEqual({ ...NOTE, updatedKind: 'person' });
    expect(toMemoryNote({ id: ID, path: 'a.md', revision: 1, size: -1, updatedAt: 'now', updatedKind: 'robot', deleted: 'yes' })).toEqual({
      id: ID, path: 'a.md', size: 0, revision: 1, updatedAt: null, updatedBy: null, updatedKind: 'agent', deleted: false,
    });
    for (const bad of [null, 'x', { id: ID, path: 'a.md' }, { id: '', path: 'a.md', revision: 1 }, { id: ID, path: '', revision: 1 }, { id: ID, path: 'a.md', revision: 0 }]) expect(toMemoryNote(bad)).toBeNull();
  });

  test('a memory that has not moved is read as such, and a moved one drops what is malformed', () => {
    expect(toAgentMemory({ moved: false, notes: [NOTE] })).toEqual(NOT_MOVED);
    const moved = toAgentMemory({ moved: true, notes: [NOTE, { id: 3 }], usage: USAGE, notMoved: [{ path: 'big.md', size: 4_200_000, reason: 'This note is over 1 MiB.' }, { path: '' }] });
    expect(moved.notes).toHaveLength(1);
    expect(moved.usage).toEqual(USAGE);
    expect(moved.notMoved).toEqual([{ path: 'big.md', size: 4_200_000, reason: 'This note is over 1 MiB.' }]);
    expect(toAgentMemory({ moved: true, usage: { notes: 1 } }).usage).toBeNull();
    expect(() => toAgentMemory({ notes: [] })).toThrow('unexpected');
  });

  test('a note page reads its text and versions; a deleted note has no text', () => {
    const detail = toMemoryNoteDetail({ note: NOTE, text: 'Less likes plain words.', versions: [{ revision: 2, size: 23, createdAt: 5, createdBy: 'user_01A', kind: 'person', deleted: false }, { revision: 0 }, { revision: 1, kind: 'import' }] });
    expect(detail.text).toBe('Less likes plain words.');
    expect(detail.versions.map((row) => [row.revision, row.kind])).toEqual([[2, 'person'], [1, 'import']]);
    expect(toMemoryNoteDetail({ note: { ...NOTE, deleted: true }, text: 'old' }).text).toBeNull();
    expect(() => toMemoryNoteDetail({ text: 'x' })).toThrow('unexpected');
    expect(toMemoryVersionDetail({ revision: 1, text: 'v1', kind: 'agent' })).toMatchObject({ revision: 1, text: 'v1', deleted: false, origin: null, thread: null, keyLabel: null });
    expect(() => toMemoryVersionDetail({ text: 'x' })).toThrow('unexpected');
  });

  test('a version names its writer when the api says it, and an older api reads as before', () => {
    const versions = toMemoryNoteDetail({ note: NOTE, text: 'x', versions: [
      { revision: 3, kind: 'agent', origin: 'key', thread: 'worker', keyLabel: 'Laptop' },
      { revision: 2, kind: 'agent', origin: 'box', thread: 'chat', keyLabel: '', agentName: 'Tony' },
      { revision: 1, kind: 'agent', origin: 'other', thread: 'side', keyLabel: 7, agentName: 7 },
    ] }).versions;
    expect(versions.map((row) => [row.origin, row.thread, row.keyLabel])).toEqual([['key', 'worker', 'Laptop'], ['box', 'chat', null], [null, null, null]]);
    expect(versions.map((row) => row.agentName)).toEqual([null, 'Tony', null]);
  });
});

describe('memory usage', () => {
  test('reads reads and writes per day and each note, asks for the range, and refuses an answer it cannot read', async () => {
    serve({ days: 30, since: 1_796_000_000_000, reads: 3, writes: 1, perDay: [{ day: '2026-12-06', reads: 3, writes: 1 }, { day: 'today' }], notes: [{ id: ID, reads: 3, lastReadAt: 1_796_000_100_000, addedAt: null }, { reads: 1 }] });
    expect(await fetchMemoryUsage(AGENT, 30)).toEqual({ days: 30, since: 1_796_000_000_000, reads: 3, writes: 1, perDay: [{ day: '2026-12-06', reads: 3, writes: 1 }], notes: [{ id: ID, reads: 3, lastReadAt: 1_796_000_100_000, addedAt: null }] });
    expect(calls[0]).toMatchObject({ url: `${API}/agents/${AGENT}/memory/usage?days=30`, method: 'GET' });
    expect(() => toMemoryUsage({ days: 14, since: 1, perDay: [] })).toThrow('unexpected');
    expect(() => toMemoryUsage({ days: 7, perDay: [] })).toThrow('unexpected');
  });

  test('reads the organization usage: every agent with its notes and bands, and the most read notes with their paths', async () => {
    const agent = { id: AGENT, name: 'Emma', kind: 'box', notes: 4, bytes: 2048, reads: 3, writes: 2, lastReadAt: 1_796_000_100_000, lastWriteAt: null, notRead: [{ days: 60, notes: 2 }, { days: 30, notes: 1 }, { days: 7, notes: 9 }] };
    serve({
      days: 7,
      since: 1_796_000_000_000,
      reads: 3,
      writes: 2,
      notes: 5,
      bytes: 3000,
      perDay: [{ day: '2026-12-06', reads: 3, writes: 2 }],
      agents: [agent, { id: 'remote00001', name: null, kind: 'remote', notes: 1 }, { name: 'no id' }],
      people: { reads: 2, lastReadAt: 1_796_000_200_000 },
      mostRead: [{ agent: AGENT, note: ID, path: 'people/less.md', reads: 3, lastReadAt: 1_796_000_100_000 }, { agent: AGENT, note: ID, reads: 1 }],
    });
    const usage = await fetchOrgMemoryUsage(7);
    expect(calls[0]).toMatchObject({ url: `${API}/memory/usage?days=7`, method: 'GET' });
    expect([usage.days, usage.reads, usage.writes, usage.notes, usage.bytes, usage.perDay.length]).toEqual([7, 3, 2, 5, 3000, 1]);
    expect(usage.agents).toEqual([
      { id: AGENT, name: 'Emma', remote: false, notes: 4, bytes: 2048, reads: 3, writes: 2, lastReadAt: 1_796_000_100_000, lastWriteAt: null, notRead: [{ days: 30, notes: 1 }, { days: 60, notes: 2 }, { days: 90, notes: 0 }] },
      { id: 'remote00001', name: null, remote: true, notes: 1, bytes: 0, reads: 0, writes: 0, lastReadAt: null, lastWriteAt: null, notRead: [{ days: 30, notes: 0 }, { days: 60, notes: 0 }, { days: 90, notes: 0 }] },
    ]);
    expect(usage.mostRead).toEqual([{ agent: AGENT, note: ID, path: 'people/less.md', reads: 3, lastReadAt: 1_796_000_100_000 }]);
    expect(() => toOrgMemoryUsage({ days: 90, since: 1, perDay: [] })).toThrow('unexpected');
    expect(usage.people).toEqual({ reads: 2, lastReadAt: 1_796_000_200_000 });
    expect(toOrgMemoryUsage({ days: 30, since: 1, perDay: [] })).toMatchObject({ agents: [], mostRead: [], notes: 0, people: { reads: 0, lastReadAt: null } });
  });
});

describe('the agent memory client', () => {
  test('reads the list, a note and a version from api.metro.box, and an older api reads as not moved', async () => {
    serve({ moved: true, notes: [NOTE], usage: USAGE, notMoved: [] });
    expect((await fetchAgentMemory(AGENT)).notes).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: `${API}/agents/${AGENT}/memory`, method: 'GET' });
    serve({ error: 'not found' }, 404);
    expect(await fetchAgentMemory(AGENT)).toEqual(NOT_MOVED);
    installTestAccount({ role: 'member' });
    serve({ error: 'no such store' }, 404);
    expect(await fetchAgentMemory(AGENT)).toEqual(NOT_SHARED);
    installTestAccount();
    serve({ error: 'boom' }, 500);
    await expect(fetchAgentMemory(AGENT)).rejects.toThrow();
    serve({ note: NOTE, text: 'x', versions: [] });
    expect((await fetchMemoryNote(AGENT, ID)).text).toBe('x');
    expect(calls[0]?.url).toBe(`${API}/agents/${AGENT}/memory/${ID}`);
    serve({ revision: 1, text: 'old' });
    expect((await fetchMemoryVersion(AGENT, ID, 1)).text).toBe('old');
    expect(calls[0]?.url).toBe(`${API}/agents/${AGENT}/memory/${ID}/versions/1`);
  });

  test('writes send the revision they started from and read the note back', async () => {
    serve({ note: NOTE });
    await createMemoryNote(AGENT, 'a.md', 'hi');
    expect(calls.at(-1)).toMatchObject({ url: `${API}/agents/${AGENT}/memory`, method: 'POST', body: { path: 'a.md', text: 'hi' } });
    await saveMemoryNote(AGENT, ID, 2, 'new');
    expect(calls.at(-1)).toMatchObject({ url: `${API}/agents/${AGENT}/memory/${ID}`, method: 'PUT', body: { text: 'new', revision: 2 } });
    await deleteMemoryNote(AGENT, ID, 2);
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', body: { revision: 2 } });
    await restoreMemoryVersion(AGENT, ID, 1);
    expect(calls.at(-1)).toMatchObject({ url: `${API}/agents/${AGENT}/memory/${ID}/restore`, method: 'POST', body: { revision: 1 } });
    expect((await moveMemoryNote(AGENT, ID, 'b.md', 2)).path).toBe('people/less.md');
    expect(calls.at(-1)).toMatchObject({ url: `${API}/agents/${AGENT}/memory/${ID}/move`, body: { path: 'b.md', revision: 2 } });
    serve({ error: 'This note changed since you read it.' }, 409);
    const stale = await saveMemoryNote(AGENT, ID, 1, 'x').catch((err: unknown) => err);
    expect(isStaleNote(stale)).toBe(true);
    serve({});
    await expect(saveMemoryNote(AGENT, ID, 1, 'x')).rejects.toThrow('unexpected');
  });
});
