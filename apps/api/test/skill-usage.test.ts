import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { newId } from '@metro-labs/core/ids';
import { recordSkillUse, type NewSkillUse } from '@metro-labs/connectors/db/skill-uses';
import { agentSkills } from '@metro-labs/connectors/db/skills';
import { agents, skillUses } from '../src/db/schema.ts';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { ADMIN, AGENT, field, MEMBER, OTHER_AGENT, startSkills, type SkillsTest } from './org-skills-fixture.ts';

let t: SkillsTest;
const ids: Record<string, string> = {};
const OTHER_NAME = `${OTHER_AGENT}.tail0000.ts.net`;

const at = (iso: string): number => Date.parse(iso);

async function use(skill: string, agent: string, when: string, extra: Partial<NewSkillUse> = {}): Promise<void> {
  await recordSkillUse(t.held.db, { id: newId(), owner: TEST_OWNER, agent, skill: ids[skill] ?? skill, skillName: skill, revision: 1, origin: 'box', token: null, thread: null, by: 'model', at: at(when), ...extra });
}

beforeAll(async () => {
  t = await startSkills();
}, PGLITE_START_MS);

beforeEach(async () => {
  await t.reset();
  await t.held.db.update(agents).set({ name: 'Rosa' }).where(eq(agents.id, AGENT));
  for (const name of ['report', 'notes', 'old', 'never']) ids[name] = field<{ id: string }>((await t.call('POST', '/api/skills', { name })).body, 'skill').id;
  await use('report', AGENT, '2026-12-02T08:00:00.000Z');
  await use('report', AGENT, '2026-12-02T08:30:00.000Z');
  await use('report', OTHER_AGENT, '2026-11-30T12:00:00.000Z', { origin: 'key', token: 'tok00000001', thread: 'chat', by: 'person' });
  await use('notes', AGENT, '2026-11-26T00:00:00.000Z', { thread: 'worker' });
  await use('notes', AGENT, '2026-11-25T23:59:59.999Z');
  await use('old', AGENT, '2026-10-20T10:00:00.000Z');
  await recordSkillUse(t.held.db, { id: newId(), owner: TEST_STRANGER, agent: AGENT, skill: ids.report ?? '', skillName: 'report', revision: 1, origin: 'box', token: null, thread: null, by: 'model', at: at('2026-12-02T07:00:00.000Z') });
}, PGLITE_STEP_MS);

afterAll(async () => {
  await t.close();
});

const zeros = (days: string[]): { day: string; uses: number }[] => days.map((day) => ({ day, uses: 0 }));

describe('the skill_uses table and its store', () => {
  test('a use keeps the agent name of the moment, and the checks refuse a key without its id, a box with one and unknown values', async () => {
    const rows = await t.held.db.select({ agent: skillUses.agent, agentName: skillUses.agentName }).from(skillUses).where(eq(skillUses.owner, TEST_OWNER));
    expect(new Set(rows.map((row) => `${row.agent} ${String(row.agentName)}`))).toEqual(new Set([`${AGENT} Rosa`, `${OTHER_AGENT} ${OTHER_NAME}`]));
    const insert = (origin: string, token: string | null, thread: string | null, by: string, revision: number): Promise<boolean> =>
      t.held.client.query('INSERT INTO skill_uses (id, owner, agent, skill, skill_name, revision, origin, token, thread, "by", at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1)', [newId(), TEST_OWNER, AGENT, ids.report, 'report', revision, origin, token, thread, by]).then(() => true, () => false);
    expect(await insert('key', 'tok00000001', 'main', 'person', 2)).toBe(true);
    const refused: [string, string | null, string | null, string, number][] = [['key', null, null, 'model', 1], ['box', 'tok00000001', null, 'model', 1], ['box', null, 'side', 'model', 1], ['box', null, null, 'robot', 1], ['box', null, null, 'model', 0], ['robot', null, null, 'model', 1]];
    for (const row of refused) expect([row, await insert(...row)]).toEqual([row, false]);
  });

  test("an agent's skills are only those of its current organization", async () => {
    await t.call('PUT', `/api/skills/${ids.report ?? ''}/agents`, { agents: [AGENT] });
    expect((await agentSkills(t.held.db, TEST_OWNER, AGENT)).map((skill) => skill.name)).toEqual(['report']);
    await t.held.db.update(agents).set({ owner: TEST_STRANGER }).where(eq(agents.id, AGENT));
    expect(await agentSkills(t.held.db, TEST_OWNER, AGENT)).toEqual([]);
    expect(await agentSkills(t.held.db, TEST_STRANGER, AGENT)).toEqual([]);
  });
});

describe('GET /api/skills/usage', () => {
  test('answers 7 UTC days by default, every day and every skill of the organization, zeros included', async () => {
    const res = await t.call('GET', '/api/skills/usage', undefined, MEMBER);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      days: 7,
      since: '2026-11-26T00:00:00.000Z',
      total: 4,
      perDay: [{ day: '2026-11-26', uses: 1 }, ...zeros(['2026-11-27', '2026-11-28', '2026-11-29']), { day: '2026-11-30', uses: 1 }, { day: '2026-12-01', uses: 0 }, { day: '2026-12-02', uses: 2 }],
      skills: [
        { id: ids.report, name: 'report', uses: 3, lastUsedAt: '2026-12-02T08:30:00.000Z', agents: 2, createdAt: '2026-12-02T09:00:00.000Z' },
        { id: ids.notes, name: 'notes', uses: 1, lastUsedAt: '2026-11-26T00:00:00.000Z', agents: 1, createdAt: '2026-12-02T09:00:00.000Z' },
        { id: ids.never, name: 'never', uses: 0, lastUsedAt: null, agents: 0, createdAt: '2026-12-02T09:00:00.000Z' },
        { id: ids.old, name: 'old', uses: 0, lastUsedAt: '2026-10-20T10:00:00.000Z', agents: 0, createdAt: '2026-12-02T09:00:00.000Z' },
      ],
      builtins: [
        { id: 'metro:memory', name: 'memory', uses: 0, lastUsedAt: null, agents: 0 },
        { id: 'metro:stage', name: 'stage', uses: 0, lastUsedAt: null, agents: 0 },
      ],
      agents: [
        { id: AGENT, name: 'Rosa', uses: 3, skills: 2 },
        { id: OTHER_AGENT, name: OTHER_NAME, uses: 1, skills: 1 },
      ],
    });
  });

  test("Metro's own skills count in the total, the days and the agents, and come apart from the organization's skills", async () => {
    await use('metro:stage', AGENT, '2026-12-01T10:00:00.000Z', { skillName: 'stage' });
    await use('metro:stage', OTHER_AGENT, '2026-12-02T10:00:00.000Z', { skillName: 'stage', origin: 'key', token: 'tok00000002' });
    await use('metro:memory', AGENT, '2026-10-01T10:00:00.000Z', { skillName: 'memory' });
    const res = await t.call('GET', '/api/skills/usage', undefined, MEMBER);
    expect(res.body).toMatchObject({
      total: 6,
      builtins: [
        { id: 'metro:stage', name: 'stage', uses: 2, lastUsedAt: '2026-12-02T10:00:00.000Z', agents: 2 },
        { id: 'metro:memory', name: 'memory', uses: 0, lastUsedAt: '2026-10-01T10:00:00.000Z', agents: 0 },
      ],
      agents: [
        { id: AGENT, name: 'Rosa', uses: 4, skills: 3 },
        { id: OTHER_AGENT, name: OTHER_NAME, uses: 2, skills: 2 },
      ],
    });
    expect(field<{ id: string }[]>(res.body, 'skills').map((skill) => skill.id)).not.toContain('metro:stage');
    const other = await t.call('GET', '/api/skills/usage', undefined, MEMBER, TEST_STRANGER);
    expect(other.body).toMatchObject({ builtins: [{ name: 'memory', uses: 0, lastUsedAt: null }, { name: 'stage', uses: 0, lastUsedAt: null }] });
  });

  test('30 days reach further back, and another range is a 400', async () => {
    const res = await t.call('GET', '/api/skills/usage?days=30');
    expect(res.status).toBe(200);
    expect(res.body.since).toBe('2026-11-03T00:00:00.000Z');
    expect(res.body.total).toBe(5);
    const perDay = field<{ day: string; uses: number }[]>(res.body, 'perDay');
    expect(perDay).toHaveLength(30);
    expect([perDay[0]?.day, perDay[29]?.day]).toEqual(['2026-11-03', '2026-12-02']);
    expect(perDay.find((day) => day.day === '2026-11-25')?.uses).toBe(1);
    for (const days of ['14', 'abc', '', '7.0']) {
      const refused = await t.call('GET', `/api/skills/usage?days=${days}`);
      expect([days, refused.status, refused.body.error]).toEqual([days, 400, 'days must be 7 or 30.']);
    }
  });

  test('another organization sees only its own rows, never a name of this one, and no sign-in is a 401', async () => {
    const other = await t.call('GET', '/api/skills/usage', undefined, ADMIN, TEST_STRANGER);
    expect(other.body).toMatchObject({ total: 1, skills: [], agents: [{ id: AGENT, name: null, uses: 1, skills: 1 }] });
    expect((await t.call('GET', '/api/skills/usage', undefined, MEMBER, TEST_STRANGER)).body).toMatchObject({ total: 0, skills: [], agents: [] });
    expect((await fetch(`${t.base}/api/skills/usage`)).status).toBe(401);
  });
});

describe('GET /api/skills/<id>/usage', () => {
  test('answers the days, the agents and the last uses of one skill, newest first', async () => {
    const res = await t.call('GET', `/api/skills/${ids.report ?? ''}/usage`, undefined, MEMBER);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      days: 7,
      since: '2026-11-26T00:00:00.000Z',
      total: 3,
      perDay: [...zeros(['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']), { day: '2026-11-30', uses: 1 }, { day: '2026-12-01', uses: 0 }, { day: '2026-12-02', uses: 2 }],
      agents: [
        { id: AGENT, name: 'Rosa', uses: 2, lastUsedAt: '2026-12-02T08:30:00.000Z' },
        { id: OTHER_AGENT, name: OTHER_NAME, uses: 1, lastUsedAt: '2026-11-30T12:00:00.000Z' },
      ],
    });
    const recent = field<Record<string, unknown>[]>(res.body, 'recent');
    expect(recent).toMatchObject([
      { at: '2026-12-02T08:30:00.000Z', agent: AGENT, agentName: 'Rosa', by: 'model', thread: null, origin: 'box', revision: 1 },
      { at: '2026-12-02T08:00:00.000Z', agent: AGENT, agentName: 'Rosa', by: 'model', thread: null, origin: 'box', revision: 1 },
      { at: '2026-11-30T12:00:00.000Z', agent: OTHER_AGENT, agentName: OTHER_NAME, by: 'person', thread: 'chat', origin: 'key', revision: 1 },
    ]);
    expect(recent.every((row) => typeof row.id === 'string' && row.id.length === 11)).toBe(true);
  });

  test('the last uses stop at 50 whatever the range, and a skill never used answers zeros', async () => {
    for (let i = 0; i < 55; i += 1) await use('never', OTHER_AGENT, new Date(at('2026-09-01T00:00:00.000Z') + i * 60_000).toISOString());
    const res = await t.call('GET', `/api/skills/${ids.never ?? ''}/usage?days=30`);
    expect(res.body).toMatchObject({ days: 30, total: 0, agents: [] });
    const recent = field<{ at: string }[]>(res.body, 'recent');
    expect(recent).toHaveLength(50);
    expect(recent[0]?.at).toBe('2026-09-01T00:54:00.000Z');
    const notes = await t.call('GET', `/api/skills/${ids.notes ?? ''}/usage?days=7`);
    expect(notes.body).toMatchObject({ total: 1, recent: [{ at: '2026-11-26T00:00:00.000Z', thread: 'worker' }, { at: '2026-11-25T23:59:59.999Z' }] });
  });

  test('a skill of another organization or none is a 404, and a bad range a 400', async () => {
    expect((await t.call('GET', `/api/skills/${ids.report ?? ''}/usage`, undefined, MEMBER, TEST_STRANGER)).status).toBe(404);
    expect((await t.call('GET', '/api/skills/zzzzzzzzzzz/usage')).status).toBe(404);
    expect((await t.call('GET', `/api/skills/${ids.report ?? ''}/usage?days=90`)).status).toBe(400);
    expect((await fetch(`${t.base}/api/skills/${ids.report ?? ''}/usage`)).status).toBe(401);
  });
});
