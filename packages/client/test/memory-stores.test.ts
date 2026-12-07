import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.js';
import { configurePlatform, memoryKeyValue } from '../src/platform.js';
import { isStaleNote, toNoteList } from '../src/api/agent-memory.js';
import {
  changeMemoryStore,
  createMemoryStore,
  deleteMemoryStore,
  fetchMemoryStores,
  fetchStoreNotes,
  giveMemoryStore,
  collectionPath,
  storeNotes,
  storesOf,
  takeMemoryStore,
  toMemoryStore,
  toMemoryStores,
} from '../src/api/memory-stores.js';
import { installTestAccount } from './account-fixture.js';

const API = 'https://api.metro.box/api';
const STORE = 'st0re000001';
const AGENT = 'emma0000001';
const NOTE_ID = 'aB3-_xYz9Qw';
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

const AGENT_ROW = { agent: AGENT, name: 'Emma', kind: 'box', policy: { write: 'ask', tools: { delete: 'deny' } } };
const STORE_VIEW = {
  id: STORE,
  name: 'Team handbook',
  slug: 'team-handbook',
  description: 'How we work.',
  notes: 12,
  bytes: 31_000,
  createdAt: 1_796_000_000_000,
  createdBy: 'user_01A',
  agents: [AGENT_ROW, { agent: 'laptop00001', name: null, kind: 'remote', policy: {} }],
};
const NOTE = { id: NOTE_ID, path: 'people/less.md', size: 23, revision: 2, updatedAt: 1_796_000_000_000, updatedBy: null, updatedKind: 'agent', deleted: false };
const USAGE = { notes: 1, notesLimit: 5000, bytes: 23, bytesLimit: 25_165_824, history: 0, historyLimit: 25_165_824 };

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

describe('reading memory collections', () => {
  test('a collection keeps what it can, reads its agents with their policy, and never trusts a shape', () => {
    expect(toMemoryStore(STORE_VIEW)).toEqual({
      ...STORE_VIEW,
      ownAgent: null,
      agents: [
        { agent: AGENT, name: 'Emma', kind: 'box', policy: { write: 'ask', tools: { delete: 'deny' } }, own: false },
        { agent: 'laptop00001', name: null, kind: 'remote', policy: {}, own: false },
      ],
    });
    const own = toMemoryStore({ ...STORE_VIEW, id: AGENT, ownAgent: AGENT, agents: [{ ...AGENT_ROW, own: true }, { agent: 'laptop00001', own: 'yes' }] });
    expect([own?.ownAgent, own?.agents.map((row) => row.own)]).toEqual([AGENT, [true, false]]);
    expect(toMemoryStore({ ...STORE_VIEW, ownAgent: '' })?.ownAgent).toBeNull();
    const loose = toMemoryStore({ id: STORE, name: 'A', slug: 'a', notes: -3, bytes: 'x', createdAt: '2026-12-07T10:00:00.000Z', agents: [{ agent: '' }, { agent: AGENT, kind: 'robot', policy: { read: 'maybe' } }, 'x'] });
    expect(loose).toEqual({ id: STORE, name: 'A', slug: 'a', description: '', notes: 0, bytes: 0, createdAt: Date.UTC(2026, 11, 7, 10), createdBy: null, ownAgent: null, agents: [{ agent: AGENT, name: null, kind: 'box', policy: {}, own: false }] });
    for (const bad of [null, 'x', { id: STORE, name: 'A' }, { id: '', name: 'A', slug: 'a' }, { id: STORE, name: 3, slug: 'a' }, { id: STORE, name: 'A', slug: '' }]) expect(toMemoryStore(bad)).toBeNull();
    expect(toMemoryStores({ stores: [STORE_VIEW, { id: 1 }] })).toHaveLength(1);
    expect(() => toMemoryStores({ store: STORE_VIEW })).toThrow('unexpected');
  });

  test('the list comes from api.metro.box, and an api without the route says collections are not offered', async () => {
    serve({ stores: [STORE_VIEW] });
    expect((await fetchMemoryStores())?.map((store) => store.slug)).toEqual(['team-handbook']);
    expect(calls[0]).toMatchObject({ url: `${API}/memory/stores`, method: 'GET' });
    serve({ error: 'not found' }, 404);
    expect(await fetchMemoryStores()).toBeNull();
    serve({ error: 'boom' }, 500);
    await expect(fetchMemoryStores()).rejects.toThrow('boom');
  });

  test('the path agents use, and the collections one agent has besides its own', () => {
    expect(collectionPath('team-handbook')).toBe('/memories/collections/team-handbook/');
    const store = toMemoryStore(STORE_VIEW);
    const other = toMemoryStore({ ...STORE_VIEW, id: 'st0re000002', agents: [] });
    const own = toMemoryStore({ ...STORE_VIEW, id: AGENT, ownAgent: AGENT, agents: [{ ...AGENT_ROW, own: true }] });
    if (store === null || other === null || own === null) throw new Error('fixture');
    expect(storesOf([store, other, own], AGENT).map((row) => row.id)).toEqual([STORE]);
    expect(storesOf([store, other], 'nobody00001')).toEqual([]);
  });
});

describe('changing memory collections', () => {
  test('creates, changes and deletes a collection, and reads it back', async () => {
    serve({ store: STORE_VIEW });
    expect((await createMemoryStore({ name: ' Team handbook ', description: '  ' })).id).toBe(STORE);
    expect(calls.at(-1)).toEqual({ url: `${API}/memory/stores`, method: 'POST', body: { name: 'Team handbook' } });
    await createMemoryStore({ name: 'Team handbook', description: ' How we work. ' });
    expect(calls.at(-1)?.body).toEqual({ name: 'Team handbook', description: 'How we work.' });
    await changeMemoryStore(STORE, { slug: 'handbook' });
    expect(calls.at(-1)).toEqual({ url: `${API}/memory/stores/${STORE}`, method: 'PATCH', body: { slug: 'handbook' } });
    serve({ deleted: true });
    await deleteMemoryStore(STORE);
    expect(calls.at(-1)).toMatchObject({ url: `${API}/memory/stores/${STORE}`, method: 'DELETE' });
    serve({});
    await expect(deleteMemoryStore(STORE)).rejects.toThrow('unexpected');
    await expect(changeMemoryStore(STORE, { name: 'x' })).rejects.toThrow('unexpected');
  });

  test('a slug clash is a conflict with the sentence the api gives', async () => {
    serve({ error: 'Another collection already has that path name.' }, 409);
    await expect(changeMemoryStore(STORE, { slug: 'taken' })).rejects.toThrow('Another collection already has that path name.');
  });

  test('gives a collection to an agent with or without a policy, and takes it back', async () => {
    serve({ store: STORE_VIEW });
    await giveMemoryStore(STORE, AGENT);
    expect(calls.at(-1)).toEqual({ url: `${API}/memory/stores/${STORE}/agents/${AGENT}`, method: 'PUT', body: {} });
    await giveMemoryStore(STORE, AGENT, { write: 'ask', tools: { delete: 'deny' } });
    expect(calls.at(-1)?.body).toEqual({ policy: { write: 'ask', tools: { delete: 'deny' } } });
    await takeMemoryStore(STORE, AGENT);
    expect(calls.at(-1)).toMatchObject({ url: `${API}/memory/stores/${STORE}/agents/${AGENT}`, method: 'DELETE' });
    serve({ error: 'Emma already has 8 collections besides its own. Remove one first.' }, 409);
    await expect(giveMemoryStore(STORE, AGENT)).rejects.toThrow('Emma already has 8 collections besides its own. Remove one first.');
  });
});

describe('the notes of a collection', () => {
  test('reads the notes and the usage, and refuses an answer without notes', async () => {
    serve({ notes: [NOTE, { id: 3 }], usage: USAGE });
    expect(await fetchStoreNotes(STORE)).toEqual({ notes: [NOTE], usage: USAGE });
    expect(calls[0]).toMatchObject({ url: `${API}/memory/stores/${STORE}/notes`, method: 'GET' });
    expect(toNoteList({ notes: [], usage: { notes: 1 } })).toEqual({ notes: [], usage: null });
    expect(() => toNoteList({ moved: true })).toThrow('unexpected');
  });

  test('every note route of an agent works on a store, with the store in place of the agent', async () => {
    const notes = storeNotes(STORE);
    const base = `${API}/memory/stores/${STORE}/notes`;
    serve({ note: NOTE, text: 'x', versions: [] });
    expect((await notes.note(NOTE_ID)).text).toBe('x');
    expect(calls.at(-1)).toMatchObject({ url: `${base}/${NOTE_ID}`, method: 'GET' });
    serve({ revision: 1, text: 'old' });
    expect((await notes.version(NOTE_ID, 1)).text).toBe('old');
    expect(calls.at(-1)?.url).toBe(`${base}/${NOTE_ID}/versions/1`);
    serve({ note: NOTE });
    await notes.create('a.md', 'hi');
    expect(calls.at(-1)).toEqual({ url: base, method: 'POST', body: { path: 'a.md', text: 'hi' } });
    await notes.save(NOTE_ID, 2, 'new');
    expect(calls.at(-1)).toEqual({ url: `${base}/${NOTE_ID}`, method: 'PUT', body: { text: 'new', revision: 2 } });
    await notes.remove(NOTE_ID, 2);
    expect(calls.at(-1)).toEqual({ url: `${base}/${NOTE_ID}`, method: 'DELETE', body: { revision: 2 } });
    await notes.restore(NOTE_ID, 1);
    expect(calls.at(-1)).toEqual({ url: `${base}/${NOTE_ID}/restore`, method: 'POST', body: { revision: 1 } });
    await notes.move(NOTE_ID, 'b.md', 2);
    expect(calls.at(-1)).toEqual({ url: `${base}/${NOTE_ID}/move`, method: 'POST', body: { path: 'b.md', revision: 2 } });
    serve({ error: 'This note changed since you read it.' }, 409);
    expect(isStaleNote(await notes.save(NOTE_ID, 1, 'x').catch((err: unknown) => err))).toBe(true);
  });
});
