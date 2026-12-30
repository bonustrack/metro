import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { recordMemoryReads, type MemoryReadCount } from '@metro-labs/connectors/db/memory-reads';
import { agentSpace } from '@metro-labs/connectors/db/memory';
import type { Actor } from '@metro-labs/connectors/memory-model';
import { putNote, writing } from '@metro-labs/connectors/memory-save';
import { openAgents } from './everyone-fixture.ts';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { addRemoteAgent, PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { ADMIN, AGENT, field, MEMBER, memoryBase, OTHER_AGENT, STRANGER_AGENT, startMemory, type MemoryTest, type NoteRow } from './agent-memory-fixture.ts';

const REMOTE = 'remote00001';
const DAY = 86_400_000;
const HOUR = 3_600_000;
const TODAY = Date.parse('2026-12-20T00:00:00.000Z');

interface AgentUsage {
  id: string;
  name: string | null;
  kind: string;
  notes: number;
  bytes: number;
  reads: number;
  writes: number;
  lastReadAt: number | null;
  lastWriteAt: number | null;
  notRead: { days: number; notes: number }[];
}

interface OrgUsage {
  days: number;
  since: number;
  reads: number;
  writes: number;
  notes: number;
  bytes: number;
  perDay: { day: string; reads: number; writes: number }[];
  agents: AgentUsage[];
  mostRead: { agent: string; note: string; path: string; reads: number; lastReadAt: number }[];
}

let t: MemoryTest;

beforeAll(async () => {
  t = await startMemory();
}, PGLITE_START_MS);

beforeEach(async () => {
  await t.reset();
  await addRemoteAgent(t.held.db, REMOTE, TEST_OWNER);
  await openAgents(t.held.db);
}, PGLITE_STEP_MS);

afterAll(async () => {
  await t.close();
});

const AS_AGENT: Actor = { kind: 'agent', by: null, agent: null, origin: 'box', token: null, thread: null };

const put = (path: string, text: string, revision?: number): Promise<string> =>
  writing(t.deps, TEST_OWNER, agentSpace(REMOTE), AS_AGENT, (w) => putNote(w, path, Buffer.from(text, 'utf8'), revision === undefined ? 'new' : { revision }));

const read = (note: string, day: string, reads: number, at: number, agent = REMOTE, owner = TEST_OWNER): MemoryReadCount => ({ owner, agent, note, day, reads, at });

const usage = async (query = '', who = MEMBER, org = TEST_OWNER): Promise<{ status: number; body: OrgUsage }> => {
  const answer = await t.call('GET', `/api/memory/usage${query}`, undefined, who, org);
  return { status: answer.status, body: answer.body as unknown as OrgUsage };
};

const agentOf = (body: OrgUsage, id: string): AgentUsage | undefined => body.agents.find((row) => row.id === id);

const bands = (row: AgentUsage | undefined): number[] => (row?.notRead ?? []).map((band) => band.notes);

async function importedNote(path: string): Promise<string> {
  return field<NoteRow[]>((await t.call('GET', memoryBase())).body, 'notes').find((row) => row.path === path)?.id ?? '';
}

describe('the organization memory usage', () => {
  test('answers every agent of the organization, the days, and the most read live notes with their paths', async () => {
    t.clock.now = TODAY - 5 * DAY + HOUR;
    const old = await put('old.md', 'old');
    t.clock.now = TODAY - 2 * DAY + HOUR;
    const hot = await put('people/hot.md', 'hot');
    await put('people/hot.md', 'hotter', 1);
    const gone = await put('gone.md', 'gone');
    expect((await t.call('DELETE', `${memoryBase(REMOTE)}/${gone}`, { revision: 1 })).status).toBe(200);
    t.clock.now = TODAY + HOUR;
    expect((await t.signed('import', { notes: [{ path: 'x.md', text: 'one' }, { path: 'y.md', text: 'two' }] })).status).toBe(200);
    const x = await importedNote('x.md');
    expect((await t.call('PUT', `${memoryBase()}/${x}`, { text: 'three', revision: 1 })).status).toBe(200);
    await recordMemoryReads(t.held.db, [
      read(hot, '2026-12-20', 3, TODAY + 60_000),
      read(hot, '2026-12-18', 2, TODAY - 2 * DAY),
      read(old, '2026-11-01', 4, Date.parse('2026-11-01T08:00:00.000Z')),
      read(gone, '2026-12-19', 1, TODAY - DAY),
      read(x, '2026-12-19', 1, TODAY - DAY + HOUR, AGENT),
      read('their00note', '2026-12-20', 9, TODAY, STRANGER_AGENT, TEST_STRANGER),
    ]);

    const week = await usage();
    expect(week.status).toBe(200);
    expect([week.body.days, week.body.since, week.body.reads, week.body.writes, week.body.notes, week.body.bytes]).toEqual([7, TODAY - 6 * DAY, 7, 6, 4, 3 + 6 + 5 + 3]);
    expect(week.body.perDay.map((row) => [row.day.slice(5), row.reads, row.writes])).toEqual([
      ['12-14', 0, 0], ['12-15', 0, 1], ['12-16', 0, 0], ['12-17', 0, 0], ['12-18', 2, 4], ['12-19', 2, 0], ['12-20', 3, 1],
    ]);
    expect(week.body.agents.map((row) => row.id)).toEqual([AGENT, REMOTE, OTHER_AGENT]);
    expect(agentOf(week.body, REMOTE)).toEqual({
      id: REMOTE, name: 'Remote', kind: 'remote', notes: 2, bytes: 9, reads: 6, writes: 5, lastReadAt: TODAY + 60_000, lastWriteAt: TODAY - 2 * DAY + HOUR,
      notRead: [{ days: 30, notes: 0 }, { days: 60, notes: 0 }, { days: 90, notes: 0 }],
    });
    expect(agentOf(week.body, AGENT)).toMatchObject({ name: 'agent000001.tail0000.ts.net', kind: 'box', notes: 2, bytes: 8, reads: 1, writes: 1, lastWriteAt: TODAY + HOUR });
    expect(agentOf(week.body, OTHER_AGENT)).toMatchObject({ notes: 0, bytes: 0, reads: 0, writes: 0, lastReadAt: null, lastWriteAt: null });
    expect(week.body.mostRead).toEqual([
      { agent: REMOTE, note: hot, path: 'people/hot.md', reads: 5, lastReadAt: TODAY + 60_000 },
      { agent: AGENT, note: x, path: 'x.md', reads: 1, lastReadAt: TODAY - DAY + HOUR },
    ]);
    expect(JSON.stringify(week.body)).not.toContain(STRANGER_AGENT);

    const month = await usage('?days=30', ADMIN);
    expect([month.body.days, month.body.perDay.length, month.body.perDay[0]?.day, month.body.reads]).toEqual([30, 30, '2026-11-21', 7]);
    const theirs = await usage('', ADMIN, TEST_STRANGER);
    expect([theirs.body.agents.map((row) => row.id), theirs.body.reads, theirs.body.mostRead]).toEqual([[STRANGER_AGENT], 9, []]);
  });

  test('counts the live notes not read in 30, 60 and 90 days, never from before reads were counted', async () => {
    t.clock.now = Date.parse('2026-11-01T09:00:00.000Z');
    await put('early.md', 'added before reads were counted');
    t.clock.now = Date.parse('2026-12-10T09:00:00.000Z');
    const seen = await put('seen.md', 'read in February');
    const longAgo = await put('long-ago.md', 'read once in December');
    t.clock.now = Date.parse('2027-01-10T09:00:00.000Z');
    await put('january.md', 'never read');
    t.clock.now = Date.parse('2027-03-01T09:00:00.000Z');
    await put('fresh.md', 'too new to be quiet');
    await recordMemoryReads(t.held.db, [read(seen, '2027-02-10', 1, Date.parse('2027-02-10T09:00:00.000Z')), read(longAgo, '2026-12-12', 1, Date.parse('2026-12-12T09:00:00.000Z'))]);
    t.clock.now = Date.parse('2027-03-20T09:00:00.000Z');
    const answer = await usage();
    expect(bands(agentOf(answer.body, REMOTE))).toEqual([1, 1, 2]);
    expect(agentOf(answer.body, REMOTE)?.notes).toBe(5);
    t.clock.now = Date.parse('2027-01-05T09:00:00.000Z');
    expect(bands(agentOf((await usage()).body, REMOTE))).toEqual([1, 0, 0]);
  });

  test('keeps the ten most read notes, most reads first', async () => {
    t.clock.now = TODAY + HOUR;
    const ids: string[] = [];
    for (let n = 0; n < 12; n += 1) ids.push(await put(`n${String(n).padStart(2, '0')}.md`, `note ${String(n)}`));
    await recordMemoryReads(t.held.db, ids.map((id, n) => read(id, '2026-12-20', n + 1, TODAY + n)));
    const top = (await usage()).body.mostRead;
    expect(top.map((row) => row.path)).toEqual(['n11.md', 'n10.md', 'n09.md', 'n08.md', 'n07.md', 'n06.md', 'n05.md', 'n04.md', 'n03.md', 'n02.md']);
    expect(top.map((row) => row.reads)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  });

  test('counts the notes of every collection, not only the agents\' own', async () => {
    t.clock.now = TODAY + HOUR;
    await put('a.md', 'one');
    const made = await t.call('POST', '/api/memory/stores', { name: 'Handbook' }, ADMIN);
    expect(made.status).toBe(200);
    const store = field<{ id: string }>(made.body, 'store');
    expect((await t.call('POST', `/api/memory/stores/${store.id}/notes`, { path: 'MEMORY.md', text: 'four' }, ADMIN)).status).toBe(200);
    const { body } = await usage();
    expect([body.notes, body.bytes, agentOf(body, REMOTE)?.notes, body.writes]).toEqual([2, 7, 1, 2]);
  });

  test('opens a path only when a note is in the most read list, and refuses a bad range or a write', async () => {
    t.clock.now = TODAY + HOUR;
    const note = await put('a.md', 'one');
    t.deps.seal = () => null;
    const quiet = await usage();
    expect(quiet.status).toBe(200);
    expect([quiet.body.notes, quiet.body.writes, quiet.body.mostRead]).toEqual([1, 1, []]);
    await recordMemoryReads(t.held.db, [read(note, '2026-12-20', 1, TODAY + HOUR)]);
    expect((await usage()).status).toBe(503);
    expect((await usage('?days=14')).status).toBe(400);
    expect((await t.call('POST', '/api/memory/usage', {})).status).toBe(405);
  });
});
