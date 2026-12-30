import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createAgentToken } from '@metro-labs/connectors/db/agent-tokens';
import { recordMemoryReads, type MemoryReadCount } from '@metro-labs/connectors/db/memory-reads';
import { agentSpace } from '@metro-labs/connectors/db/memory';
import type { Actor } from '@metro-labs/connectors/memory-model';
import { putNote, writing } from '@metro-labs/connectors/memory-save';
import { openAgents } from './everyone-fixture.ts';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { addRemoteAgent, PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { ADMIN, AGENT, field, MEMBER, memoryBase, OTHER_AGENT, startMemory, type MemoryTest, type NoteRow } from './agent-memory-fixture.ts';

const REMOTE = 'remote00001';
const DAY = 86_400_000;
const TODAY = Date.parse('2026-12-20T00:00:00.000Z');

interface Version {
  revision: number;
  kind: string;
  origin: string | null;
  thread: string | null;
  keyLabel: string | null;
}

interface Usage {
  days: number;
  since: number;
  reads: number;
  writes: number;
  perDay: { day: string; reads: number; writes: number }[];
  notes: { id: string; reads: number; lastReadAt: number | null; addedAt: number | null }[];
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

const actor = (extra: Partial<Actor>): Actor => ({ kind: 'agent', by: null, agent: null, origin: 'box', token: null, thread: null, ...extra });

const put = (agent: string, path: string, text: string, who: Actor, revision?: number): Promise<string> =>
  writing(t.deps, TEST_OWNER, agentSpace(agent), who, (w) => putNote(w, path, Buffer.from(text, 'utf8'), revision === undefined ? 'new' : { revision }));

const versions = async (agent: string, id: string): Promise<Version[]> => field<Version[]>((await t.call('GET', `${memoryBase(agent)}/${id}`, undefined, MEMBER)).body, 'versions');

const usage = async (agent: string, query = '', who = MEMBER, org = TEST_OWNER): Promise<{ status: number; body: Usage }> => {
  const answer = await t.call('GET', `${memoryBase(agent)}/usage${query}`, undefined, who, org);
  return { status: answer.status, body: answer.body as unknown as Usage };
};

const read = (note: string, day: string, reads: number, at: number, agent = REMOTE): MemoryReadCount => ({ owner: TEST_OWNER, agent, note, day, reads, at });

describe('who wrote each version', () => {
  test('a version names its origin and thread, and an access key by its label, never its id', async () => {
    const key = await createAgentToken(t.held.db, { owner: TEST_OWNER, agent: REMOTE, label: 'Laptop', createdBy: ADMIN, now: t.clock.now, scopes: ['memory'] });
    const theirs = await createAgentToken(t.held.db, { owner: TEST_OWNER, agent: OTHER_AGENT, label: 'Other', createdBy: ADMIN, now: t.clock.now });
    const id = await put(REMOTE, 'a.md', 'one', actor({ origin: 'key', token: key.row.id, thread: 'main' }));
    await put(REMOTE, 'a.md', 'two', actor({ origin: 'key', token: theirs.row.id }), 1);
    await put(REMOTE, 'a.md', 'three', actor({ thread: 'worker' }), 2);
    await put(REMOTE, 'a.md', 'four', actor({ kind: 'routine', thread: 'chat' }), 3);
    expect((await t.call('PUT', `${memoryBase(REMOTE)}/${id}`, { text: 'five', revision: 4 })).status).toBe(200);
    expect((await versions(REMOTE, id)).map(({ revision, kind, origin, thread, keyLabel }) => ({ revision, kind, origin, thread, keyLabel }))).toEqual([
      { revision: 5, kind: 'person', origin: null, thread: null, keyLabel: null },
      { revision: 4, kind: 'routine', origin: 'box', thread: 'chat', keyLabel: null },
      { revision: 3, kind: 'agent', origin: 'box', thread: 'worker', keyLabel: null },
      { revision: 2, kind: 'agent', origin: 'key', thread: null, keyLabel: null },
      { revision: 1, kind: 'agent', origin: 'key', thread: 'main', keyLabel: 'Laptop' },
    ]);
    const one = await t.call('GET', `${memoryBase(REMOTE)}/${id}/versions/1`, undefined, MEMBER);
    expect(one.body).toMatchObject({ revision: 1, origin: 'key', thread: 'main', keyLabel: 'Laptop', text: 'one' });
    expect(JSON.stringify(one.body)).not.toContain(key.row.id);
  });
});

describe('memory usage', () => {
  test('answers reads and writes per UTC day, and each live note with its reads in the range and its last read', async () => {
    t.clock.now = TODAY - 5 * DAY + 3_600_000;
    const old = await put(REMOTE, 'old.md', 'old', actor({}));
    t.clock.now = TODAY - 2 * DAY + 3_600_000;
    const hot = await put(REMOTE, 'hot.md', 'hot', actor({ origin: 'key', token: 'tok00000001' }));
    await put(REMOTE, 'hot.md', 'hotter', actor({}), 1);
    const gone = await put(REMOTE, 'gone.md', 'gone', actor({}));
    expect((await t.call('DELETE', `${memoryBase(REMOTE)}/${gone}`, { revision: 1 })).status).toBe(200);
    t.clock.now = TODAY + 3_600_000;
    await recordMemoryReads(t.held.db, [
      read(hot, '2026-12-20', 3, TODAY + 60_000),
      read(hot, '2026-12-18', 2, TODAY - 2 * DAY),
      read(old, '2026-11-01', 4, Date.parse('2026-11-01T08:00:00.000Z')),
      read(gone, '2026-12-19', 1, TODAY - DAY),
      read(hot, '2026-12-20', 9, TODAY, OTHER_AGENT),
    ]);
    const week = await usage(REMOTE);
    expect(week.status).toBe(200);
    expect(week.body.days).toBe(7);
    expect(week.body.since).toBe(TODAY - 6 * DAY);
    expect(week.body.perDay.map((row) => row.day)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
    expect(week.body.perDay.map((row) => [row.reads, row.writes])).toEqual([[0, 0], [0, 1], [0, 0], [0, 0], [2, 4], [1, 0], [3, 0]]);
    expect([week.body.reads, week.body.writes]).toEqual([6, 5]);
    expect(week.body.notes).toEqual([
      { id: hot, reads: 5, lastReadAt: TODAY + 60_000, addedAt: TODAY - 2 * DAY + 3_600_000 },
      { id: old, reads: 0, lastReadAt: Date.parse('2026-11-01T08:00:00.000Z'), addedAt: TODAY - 5 * DAY + 3_600_000 },
    ]);
    const month = await usage(REMOTE, '?days=30');
    expect([month.body.days, month.body.perDay.length, month.body.perDay[0]?.day, month.body.reads]).toEqual([30, 30, '2026-11-21', 6]);
  });

  test('does not count what the move from the server wrote as writes', async () => {
    t.clock.now = TODAY + 3_600_000;
    expect((await t.signed('import', { notes: [{ path: 'a.md', text: 'one' }, { path: 'b.md', text: 'two' }] })).status).toBe(200);
    const id = field<NoteRow[]>((await t.call('GET', memoryBase())).body, 'notes').find((row) => row.path === 'a.md')?.id ?? '';
    expect((await t.call('PUT', `${memoryBase()}/${id}`, { text: 'three', revision: 1 })).status).toBe(200);
    const answer = await usage(AGENT);
    expect([answer.body.writes, answer.body.perDay.at(-1)?.writes, answer.body.notes.length]).toEqual([1, 1, 2]);
  });

  test('any member of the organization reads it, without the sealing key, and nobody else', async () => {
    t.deps.seal = () => null;
    const empty = await usage(AGENT);
    expect(empty.status).toBe(200);
    expect([empty.body.reads, empty.body.writes, empty.body.notes]).toEqual([0, 0, []]);
    expect((await usage(REMOTE, '', ADMIN)).status).toBe(200);
    expect((await usage(REMOTE, '', ADMIN, TEST_STRANGER)).status).toBe(404);
    expect((await usage(REMOTE, '?days=14')).status).toBe(400);
    expect((await t.call('POST', `${memoryBase(REMOTE)}/usage`, {})).status).toBe(405);
  });
});
