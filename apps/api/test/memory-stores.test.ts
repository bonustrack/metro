import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { storeSpace } from '@metro-labs/connectors/db/memory';
import { recordMemoryReads } from '@metro-labs/connectors/db/memory-reads';
import { memoryNotes, memoryReads, memoryStoreAgents } from '@metro-labs/connectors/db/memory-schema';
import type { Actor } from '@metro-labs/connectors/memory-model';
import { putNote, writing } from '@metro-labs/connectors/memory-save';
import { moveAgentRows } from '../src/db/servers.ts';
import { moveAgentMemory } from '../src/memory/move.ts';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { ADMIN, AGENT, field, MEMBER, OTHER_AGENT, STRANGER_AGENT, startMemory, type MemoryTest, type NoteRow } from './agent-memory-fixture.ts';

const MIB = 1024 * 1024;
const BASE = '/api/memory/stores';
const ADMIN_ONLY = 'Only an admin of the organization can change a memory collection.';
const AGENT_NAME = 'agent000001.tail0000.ts.net';

interface StoreView {
  id: string;
  name: string;
  slug: string;
  description: string;
  notes: number;
  bytes: number;
  createdAt: number;
  createdBy: string;
  ownAgent: string | null;
  agents: { agent: string; name: string | null; kind: string; policy: Record<string, unknown>; own: boolean }[];
}

interface Version {
  revision: number;
  kind: string;
  createdBy: string | null;
  origin: string | null;
  agent: string | null;
  agentName: string | null;
  deleted: boolean;
}

let t: MemoryTest;

beforeAll(async () => {
  t = await startMemory();
}, PGLITE_START_MS);

beforeEach(async () => {
  await t.reset();
}, PGLITE_STEP_MS);

afterAll(async () => {
  await t.close();
});

const storeOf = (body: Record<string, unknown>): StoreView => field<StoreView>(body, 'store');

async function make(name: string, description?: string, org = TEST_OWNER): Promise<StoreView> {
  const made = await t.call('POST', BASE, { name, ...(description === undefined ? {} : { description }) }, ADMIN, org);
  expect(made.status).toBe(200);
  return storeOf(made.body);
}

const listOf = async (org = TEST_OWNER): Promise<StoreView[]> => field<StoreView[]>((await t.call('GET', BASE, undefined, MEMBER, org)).body, 'stores');

const othersOf = async (org = TEST_OWNER): Promise<StoreView[]> => (await listOf(org)).filter((store) => store.ownAgent === null);

const AS_AGENT: Actor = { kind: 'agent', by: null, agent: AGENT, origin: 'box', token: null, thread: 'worker' };

describe('stores', () => {
  test('members read the list, admins add, rename and delete; the slug comes from the name, unique with a number', async () => {
    expect(await othersOf()).toEqual([]);
    expect(await t.call('POST', BASE, { name: 'Team handbook' }, MEMBER)).toEqual({ status: 403, body: { error: ADMIN_ONLY } });
    const first = await make('Team handbook', 'How we work.');
    expect(first).toEqual({ id: first.id, name: 'Team handbook', slug: 'team-handbook', description: 'How we work.', notes: 0, bytes: 0, createdAt: t.clock.now, createdBy: ADMIN, ownAgent: null, agents: [] });
    expect(first.id).toMatch(/^[A-Za-z0-9_-]{11}$/);
    expect((await make('Team handbook!')).slug).toBe('team-handbook-2');
    expect((await make('Team  Handbook')).slug).toBe('team-handbook-3');
    expect((await make('***')).slug).toBe('collection');
    expect((await make('Ç'.repeat(64))).slug).toBe('c'.repeat(40));
    expect((await t.call('POST', BASE, { name: ' ' })).status).toBe(400);
    expect((await t.call('POST', BASE, { name: 'x'.repeat(65) })).status).toBe(400);
    expect((await t.call('POST', BASE, { name: 'x', description: 'd'.repeat(501) })).status).toBe(400);
    const renamed = await t.call('PATCH', `${BASE}/${first.id}`, { name: 'Handbook', description: '' });
    expect(storeOf(renamed.body)).toMatchObject({ name: 'Handbook', slug: 'team-handbook', description: '' });
    expect(storeOf((await t.call('PATCH', `${BASE}/${first.id}`, { slug: 'handbook' })).body).slug).toBe('handbook');
    expect((await t.call('PATCH', `${BASE}/${first.id}`, { slug: 'team-handbook-2' })).status).toBe(409);
    for (const slug of ['Bad', '-x', 'x-', 'a'.repeat(41), '', 'a_b']) expect((await t.call('PATCH', `${BASE}/${first.id}`, { slug })).status).toBe(400);
    expect((await t.call('PATCH', `${BASE}/${first.id}`, { name: 'x' }, MEMBER)).status).toBe(403);
    const listed = await othersOf();
    expect(listed.map((store) => store.name).sort()).toEqual(['***', 'Handbook', 'Team  Handbook', 'Team handbook!', 'Ç'.repeat(64)]);
    expect(await t.call('DELETE', `${BASE}/${first.id}`)).toEqual({ status: 200, body: { deleted: true } });
    expect((await t.call('DELETE', `${BASE}/${first.id}`)).status).toBe(404);
  });

  test("another organization's store is a 404 on every route, and its list never shows", async () => {
    const theirs = await make('Theirs', undefined, TEST_STRANGER);
    expect(await othersOf()).toEqual([]);
    expect((await listOf()).map((store) => store.ownAgent).sort()).toEqual([AGENT, OTHER_AGENT]);
    for (const [method, path, body] of [
      ['PATCH', `${BASE}/${theirs.id}`, { name: 'x' }],
      ['DELETE', `${BASE}/${theirs.id}`, undefined],
      ['PUT', `${BASE}/${theirs.id}/agents/${AGENT}`, {}],
      ['DELETE', `${BASE}/${theirs.id}/agents/${AGENT}`, undefined],
      ['GET', `${BASE}/${theirs.id}/notes`, undefined],
      ['POST', `${BASE}/${theirs.id}/notes`, { path: 'a.md', text: 'a' }],
    ] as const) expect((await t.call(method, path, body)).status).toBe(404);
  });

  test('admins give a store to agents of the organization with a policy, at most 8 an agent, and take it back', async () => {
    await listOf();
    const store = await make('Handbook');
    const given = await t.call('PUT', `${BASE}/${store.id}/agents/${AGENT}`, { policy: { write: 'ask', tools: { delete: 'deny' } } });
    expect(storeOf(given.body).agents).toEqual([{ agent: AGENT, name: AGENT_NAME, kind: 'box', policy: { write: 'ask', tools: { delete: 'deny' } }, own: false }]);
    expect(storeOf((await t.call('PUT', `${BASE}/${store.id}/agents/${AGENT}`)).body).agents[0]?.policy).toEqual({});
    expect((await t.call('PUT', `${BASE}/${store.id}/agents/${AGENT}`, { policy: { write: 'maybe' } })).status).toBe(400);
    expect((await t.call('PUT', `${BASE}/${store.id}/agents/${STRANGER_AGENT}`, {})).status).toBe(404);
    expect((await t.call('PUT', `${BASE}/${store.id}/agents/${OTHER_AGENT}`, {}, MEMBER)).status).toBe(403);
    const more = await Promise.all(Array.from({ length: 8 }, (_, i) => make(`Store ${String(i)}`)));
    for (const one of more.slice(0, 7)) expect((await t.call('PUT', `${BASE}/${one.id}/agents/${AGENT}`, {})).status).toBe(200);
    const full = await t.call('PUT', `${BASE}/${more[7]?.id ?? ''}/agents/${AGENT}`, {});
    expect(full).toEqual({ status: 409, body: { error: 'This agent already has 8 collections besides its own, the most an agent can have. Take one away from it first.' } });
    expect((await t.call('PUT', `${BASE}/${store.id}/agents/${AGENT}`, { policy: { read: 'deny' } })).status).toBe(200);
    expect(storeOf((await t.call('DELETE', `${BASE}/${store.id}/agents/${AGENT}`)).body).agents).toEqual([]);
    expect((await t.call('PUT', `${BASE}/${more[7]?.id ?? ''}/agents/${AGENT}`, {})).status).toBe(200);
  });
});

describe('the notes of a store', () => {
  test('answer like an agent memory: the list with its usage, a note with versions, edit, restore, move and delete, admins only', async () => {
    const store = await make('Handbook');
    const notes = `${BASE}/${store.id}/notes`;
    expect((await t.call('POST', notes, { path: 'MEMORY.md', text: '# Handbook\n' }, MEMBER)).status).toBe(403);
    const made = await t.call('POST', notes, { path: 'MEMORY.md', text: '# Handbook\n' });
    const note = field<NoteRow>(made.body, 'note');
    expect(note).toMatchObject({ path: 'MEMORY.md', size: 11, revision: 1, updatedKind: 'person', updatedBy: ADMIN, deleted: false });
    const listed = await t.call('GET', notes, undefined, MEMBER);
    expect(listed.body).toEqual({ notes: [note], usage: { notes: 1, notesLimit: 5000, bytes: 11, bytesLimit: 24 * MIB, history: 0, historyLimit: 24 * MIB } });
    expect((await t.call('PUT', `${notes}/${note.id}`, { text: '# Team\n', revision: 1 })).status).toBe(200);
    expect((await t.call('PUT', `${notes}/${note.id}`, { text: '# Stale\n', revision: 1 })).status).toBe(409);
    expect((await t.call('POST', `${notes}/${note.id}/restore`, { revision: 1 })).status).toBe(200);
    expect(field<NoteRow>((await t.call('POST', `${notes}/${note.id}/move`, { path: 'index.md' })).body, 'note').path).toBe('index.md');
    const read = await t.call('GET', `${notes}/${note.id}`, undefined, MEMBER);
    expect(field<string>(read.body, 'text')).toBe('# Handbook\n');
    expect(field<Version[]>(read.body, 'versions').map((v) => [v.revision, v.kind, v.createdBy, v.agent])).toEqual([[4, 'person', ADMIN, null], [3, 'person', ADMIN, null], [2, 'person', ADMIN, null], [1, 'person', ADMIN, null]]);
    expect(field<string>((await t.call('GET', `${notes}/${note.id}/versions/2`)).body, 'text')).toBe('# Team\n');
    expect(field<NoteRow>((await t.call('DELETE', `${notes}/${note.id}`, { revision: 4 })).body, 'note').deleted).toBe(true);
    expect(storeOf((await t.call('PATCH', `${BASE}/${store.id}`, {})).body)).toMatchObject({ notes: 0, bytes: 0 });
  });

  test("a version an agent wrote names that agent; a store's limits are its own; its notes go with it", async () => {
    const store = await make('Handbook');
    await writing(t.deps, TEST_OWNER, storeSpace(store.id), AS_AGENT, (w) => putNote(w, 'a.md', Buffer.from('from the agent\n', 'utf8'), 'new'));
    const [row] = field<NoteRow[]>((await t.call('GET', `${BASE}/${store.id}/notes`)).body, 'notes');
    const versions = field<Version[]>((await t.call('GET', `${BASE}/${store.id}/notes/${row?.id ?? ''}`)).body, 'versions');
    expect(versions.map((v) => [v.kind, v.origin, v.agent, v.agentName])).toEqual([['agent', 'box', AGENT, AGENT_NAME]]);
    t.deps.limits = { agentNotes: 1 };
    expect(await t.call('POST', `${BASE}/${store.id}/notes`, { path: 'b.md', text: 'b' })).toEqual({ status: 413, body: { error: 'A collection keeps 1 notes at most. Delete notes it no longer needs.' } });
    t.deps.limits = {};
    expect((await t.call('DELETE', `${BASE}/${store.id}`)).status).toBe(200);
    expect(await t.held.db.select().from(memoryNotes).where(eq(memoryNotes.store, store.id))).toEqual([]);
    expect((await t.call('GET', `${BASE}/${store.id}/notes`)).status).toBe(404);
  });

  test("a store note never shows in an agent's own memory or the per-agent usage, and counts in the organization's total", async () => {
    expect((await t.signed('import', { notes: [{ path: 'MEMORY.md', text: '# Mine\n' }] })).status).toBe(200);
    const store = await make('Handbook');
    await t.call('PUT', `${BASE}/${store.id}/agents/${AGENT}`, {});
    await writing(t.deps, TEST_OWNER, storeSpace(store.id), AS_AGENT, (w) => putNote(w, 'MEMORY.md', Buffer.from('# Shared\n', 'utf8'), 'new'));
    expect(field<NoteRow[]>((await t.call('GET', `/api/agents/${AGENT}/memory`)).body, 'notes').map((row) => row.path)).toEqual(['MEMORY.md']);
    const usage = await t.call('GET', '/api/memory/usage?days=7');
    expect(field<{ id: string }[]>(usage.body, 'agents').map((row) => row.id).sort()).toEqual([AGENT, OTHER_AGENT]);
    expect(field<{ id: string; notes: number }[]>(usage.body, 'agents').find((row) => row.id === AGENT)?.notes).toBe(1);
    expect(field<number>(usage.body, 'notes')).toBe(2);
    expect(field<number>(usage.body, 'writes')).toBe(1);
  });

  test('an agent moved to another organization loses its stores and its reads of them, and the store keeps its notes', async () => {
    const store = await make('Handbook');
    await t.call('PUT', `${BASE}/${store.id}/agents/${AGENT}`, {});
    const note = await writing(t.deps, TEST_OWNER, storeSpace(store.id), AS_AGENT, (w) => putNote(w, 'a.md', Buffer.from('kept\n', 'utf8'), 'new'));
    await recordMemoryReads(t.held.db, [{ owner: TEST_OWNER, agent: AGENT, note, day: '2026-12-02', reads: 2, at: t.clock.now }, { owner: TEST_OWNER, agent: AGENT, note: 'own00000001', day: '2026-12-02', reads: 1, at: t.clock.now }]);
    await t.held.db.transaction((tx) => moveAgentRows(tx, AGENT, TEST_OWNER, TEST_STRANGER, (inner, id, from, to) => moveAgentMemory(inner, t.seal, id, from, to)));
    expect((await t.held.db.select().from(memoryStoreAgents)).map((row) => [row.store, row.agent])).toEqual([[AGENT, AGENT]]);
    expect((await t.held.db.select().from(memoryReads)).map((row) => [row.owner, row.note])).toEqual([[TEST_STRANGER, 'own00000001']]);
    expect(field<NoteRow[]>((await t.call('GET', `${BASE}/${store.id}/notes`)).body, 'notes').map((row) => row.path)).toEqual(['a.md']);
    expect(storeOf((await t.call('PATCH', `${BASE}/${store.id}`, {})).body).agents).toEqual([]);
  });
});
