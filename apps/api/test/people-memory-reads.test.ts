import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { sql } from 'drizzle-orm';
import { agentSpace } from '@metro-labs/connectors/db/memory';
import { moveMemoryReads, recordMemoryReads, type MemoryReadCount } from '@metro-labs/connectors/db/memory-reads';
import type { Actor } from '@metro-labs/connectors/memory-model';
import { putNote, writing } from '@metro-labs/connectors/memory-save';
import { grant } from './access-fixture.ts';
import { everyoneRole, openAgents } from './everyone-fixture.ts';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { addRemoteAgent, PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { ADMIN, field, MEMBER, memoryBase, startMemory, type MemoryTest } from './agent-memory-fixture.ts';

const REMOTE = 'remote00001';
const LAPTOP = 'remote00002';
const READER = 'user_01MEMREADER';
const OUTSIDER = 'user_01MEMOUTSIDER';
const TODAY = Date.parse('2026-12-20T00:00:00.000Z');
const AS_AGENT: Actor = { kind: 'agent', by: null, agent: null, origin: 'box', token: null, thread: null };

interface Usage {
  reads: number;
  perDay: { day: string; reads: number }[];
  notes: { id: string; reads: number; lastReadAt: number | null }[];
  people?: { reads: number; lastReadAt: number | null };
  agents?: { id: string; reads: number; notRead: { days: number; notes: number }[] }[];
  mostRead?: { agent: string; note: string; reads: number }[];
}

let t: MemoryTest;

const put = (agent: string, path: string): Promise<string> => writing(t.deps, TEST_OWNER, agentSpace(agent), AS_AGENT, (w) => putNote(w, path, Buffer.from(path, 'utf8'), 'new'));

const byPerson = (note: string, reads: number, user = READER, owner = TEST_OWNER): MemoryReadCount => ({ owner, agent: null, user, note, day: '2026-12-20', reads, at: TODAY + reads });

const byAgent = (note: string, reads: number, agent = REMOTE): MemoryReadCount => ({ owner: TEST_OWNER, agent, note, day: '2026-12-20', reads, at: TODAY });

async function collectionNote(name: string): Promise<string> {
  const store = field<{ id: string }>((await t.call('POST', '/api/memory/stores', { name })).body, 'store').id;
  return field<{ id: string }>((await t.call('POST', `/api/memory/stores/${store}/notes`, { path: 'a.md', text: name })).body, 'note').id;
}

async function answer(path: string, who = ADMIN): Promise<Usage> {
  const got = await t.call('GET', path, undefined, who);
  expect([path, got.status]).toEqual([path, 200]);
  return got.body as unknown as Usage;
}

const stored = async (): Promise<unknown[]> => (await t.held.db.execute(sql`SELECT agent, user_id, note, reads FROM memory_reads ORDER BY note, agent NULLS LAST`)).rows;

beforeAll(async () => {
  t = await startMemory();
}, PGLITE_START_MS);

beforeEach(async () => {
  await t.reset();
  await addRemoteAgent(t.held.db, REMOTE, TEST_OWNER);
  await addRemoteAgent(t.held.db, LAPTOP, TEST_OWNER);
  await t.held.db.execute(sql`INSERT INTO users (id, updated_at) VALUES (${READER}, 'now'), (${OUTSIDER}, 'now')`);
  await t.held.db.execute(sql`INSERT INTO memberships (id, organization, user_id, role, created_at, updated_at) VALUES ('om_01MEMREADER000000000000000', ${TEST_OWNER}, ${READER}, 'member', 1, 1)`);
  t.clock.now = TODAY + 3_600_000;
  await openAgents(t.held.db);
}, PGLITE_STEP_MS);

afterAll(async () => {
  await t.close();
});

describe("a person's memory reads", () => {
  test("are kept for a member of the organization only, apart from any agent's", async () => {
    const note = await put(REMOTE, 'a.md');
    await recordMemoryReads(t.held.db, [byPerson(note, 1), byPerson(note, 2), byAgent(note, 1), byPerson(note, 5, OUTSIDER), byPerson(note, 7, READER, TEST_STRANGER)]);
    expect(await stored()).toEqual([
      { agent: REMOTE, user_id: null, note, reads: 1 },
      { agent: null, user_id: READER, note, reads: 3 },
    ]);
  });

  test("count on the agent whose note was read, in the organization's totals, Most read, and people's own line", async () => {
    const note = await put(REMOTE, 'people/hot.md');
    const other = await put(LAPTOP, 'other.md');
    await recordMemoryReads(t.held.db, [byPerson(note, 4), byPerson(other, 2), byAgent(note, 1)]);
    const own = await answer(`${memoryBase(REMOTE)}/usage`);
    expect([own.reads, own.notes.find((row) => row.id === note)?.reads]).toEqual([5, 5]);
    expect((await answer(`${memoryBase(LAPTOP)}/usage`)).notes.find((row) => row.id === other)?.reads).toBe(2);
    const org = await answer('/api/memory/usage');
    expect([org.reads, org.people]).toEqual([7, { reads: 6, lastReadAt: TODAY + 4 }]);
    expect(org.agents?.find((row) => row.id === REMOTE)?.reads).toBe(1);
    expect(org.mostRead?.map((row) => [row.agent, row.note, row.reads])).toEqual([[REMOTE, note, 5], [LAPTOP, other, 2]]);
  });

  test('a member counts only the reads of collections shared with them', async () => {
    const note = await put(REMOTE, 'a.md');
    await recordMemoryReads(t.held.db, [byPerson(note, 4)]);
    t.shared.all = false;
    expect((await answer('/api/memory/usage', MEMBER)).people).toEqual({ reads: 0, lastReadAt: null });
    t.shared.all = true;
    expect((await answer('/api/memory/usage', MEMBER)).people?.reads).toBe(4);
  });

  test("a member with one collection shared counts only that collection's reads, in every total and in Most read", async () => {
    t.shared.all = false;
    const note = await put(REMOTE, 'a.md');
    const other = await put(LAPTOP, 'b.md');
    const handbook = await collectionNote('Handbook');
    await recordMemoryReads(t.held.db, [byPerson(note, 4), byPerson(other, 20), byPerson(handbook, 300)]);
    await grant(t.held.db, TEST_OWNER, { kind: 'memory', id: REMOTE }, { kind: 'role', id: await everyoneRole(t.held.db, TEST_OWNER) });
    const member = await answer('/api/memory/usage', MEMBER);
    expect([member.people, member.reads, member.perDay.map((row) => row.reads)]).toEqual([{ reads: 4, lastReadAt: TODAY + 4 }, 4, [0, 0, 0, 0, 0, 0, 4]]);
    expect(member.mostRead?.map((row) => [row.agent, row.note, row.reads])).toEqual([[REMOTE, note, 4]]);
    const admin = await answer('/api/memory/usage');
    expect([admin.people?.reads, admin.reads]).toEqual([324, 324]);
  });

  test("count as the last read of an agent's note in Not read", async () => {
    t.clock.now = Date.parse('2026-12-01T09:00:00.000Z');
    const note = await put(REMOTE, 'quiet.md');
    await recordMemoryReads(t.held.db, [{ ...byPerson(note, 1), day: '2027-02-10', at: Date.parse('2027-02-10T09:00:00.000Z') }]);
    t.clock.now = Date.parse('2027-03-20T09:00:00.000Z');
    const remote = (await answer('/api/memory/usage')).agents?.find((row) => row.id === REMOTE);
    expect(remote?.notRead.map((band) => band.notes)).toEqual([1, 0, 0]);
  });

  test('go when the agent whose note was read moves to another organization', async () => {
    const note = await put(REMOTE, 'a.md');
    const kept = await put(LAPTOP, 'b.md');
    await recordMemoryReads(t.held.db, [byPerson(note, 1), byPerson(kept, 1)]);
    await moveMemoryReads(t.held.db, REMOTE, TEST_OWNER, TEST_STRANGER);
    expect(await stored()).toEqual([{ agent: null, user_id: READER, note: kept, reads: 1 }]);
  });
});
