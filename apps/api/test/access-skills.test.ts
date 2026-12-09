import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { newId } from '@metro-labs/core/ids';
import { recordSkillUse } from '@metro-labs/connectors/db/skill-uses';
import { asUser, BOSS, DIRECT, expectedFor, PLAIN, SALES, seedPeople, shareFour, sortedIds, type Shared } from './access-fixture.ts';
import { TEST_OWNER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { AGENT, field, startSkills, type SkillsTest } from './org-skills-fixture.ts';

const EVERYBODY = [BOSS, PLAIN, SALES, DIRECT];

let t: SkillsTest;
let ids: Shared;

const get = async (path: string, user: string): Promise<Response> => fetch(`${t.base}${path}`, { headers: { authorization: await asUser(user, TEST_OWNER) } });

const json = async <T>(path: string, user: string): Promise<T> => {
  const res = await get(path, user);
  expect([path, res.status]).toEqual([path, 200]);
  return (await res.json()) as T;
};

async function create(name: string): Promise<string> {
  const res = await t.call('POST', '/api/skills', { name });
  expect(res.status).toBe(200);
  return field<{ id: string }>(res.body, 'skill').id;
}

beforeAll(async () => {
  t = await startSkills();
}, PGLITE_START_MS);

beforeEach(async () => {
  await t.reset();
  t.shared.all = false;
  const people = await seedPeople(t.held.db, TEST_OWNER);
  ids = { open: await create('open'), role: await create('role'), own: await create('own'), hidden: await create('hidden') };
  await shareFour(t.held.db, TEST_OWNER, people, 'skill', ids);
  expect((await t.call('PUT', `/api/skills/${ids.hidden}/agents`, { agents: [AGENT] })).status).toBe(200);
  expect((await t.call('PUT', `/api/skills/${ids.open}/agents`, { agents: [AGENT] })).status).toBe(200);
}, PGLITE_STEP_MS);

afterAll(async () => {
  await t.close();
});

describe('skills a member is allowed', () => {
  test("the list, an agent's skills and every read of one skill follow its grants; an admin sees them all", async () => {
    for (const user of EVERYBODY) {
      const listed = await json<{ skills: { id: string }[]; usage: unknown }>('/api/skills', user);
      expect([user, sortedIds(listed.skills)]).toEqual([user, expectedFor(user, ids)]);
      expect(listed.usage === null).toBe(user !== BOSS);
      const given = await json<{ skills: { id: string }[] }>(`/api/agents/${AGENT}/skills`, user);
      expect([user, sortedIds(given.skills)]).toEqual([user, user === BOSS ? [ids.open, ids.hidden].sort() : [ids.open]]);
      for (const id of Object.values(ids)) {
        const shown = expectedFor(user, ids).includes(id) ? 200 : 404;
        for (const path of [`/api/skills/${id}`, `/api/skills/${id}/revisions/1`, `/api/skills/${id}/files/SKILL.md`, `/api/skills/${id}/usage`]) {
          expect([user, path, (await get(path, user)).status]).toEqual([user, path, shown]);
        }
      }
    }
    expect(await (await get(`/api/skills/${ids.hidden}`, PLAIN)).json()).toEqual(await (await get('/api/skills/skillabsent', PLAIN)).json());
  });

  test("usage counts only allowed skills and Metro's own, in the total, the days and the agents", async () => {
    const at = Date.parse('2026-12-02T08:00:00.000Z');
    const use = async (skill: string): Promise<void> => {
      await recordSkillUse(t.held.db, { id: newId(), owner: TEST_OWNER, agent: AGENT, skill, skillName: skill, revision: 1, origin: 'box', token: null, thread: null, by: 'model', at });
    };
    for (const skill of [ids.open, ids.open, ids.hidden, ids.hidden, ids.hidden, ids.role, 'metro:stage']) await use(skill);
    interface Usage { total: number; perDay: { uses: number }[]; skills: { id: string; uses: number }[]; builtins: { name: string; uses: number }[]; agents: { id: string; uses: number; skills: number }[] }
    const plain = await json<Usage>('/api/skills/usage', PLAIN);
    expect(plain.total).toBe(3);
    expect(plain.perDay.reduce((sum, day) => sum + day.uses, 0)).toBe(3);
    expect(plain.skills.map((row) => [row.id, row.uses])).toEqual([[ids.open, 2]]);
    expect(plain.builtins.find((row) => row.name === 'stage')?.uses).toBe(1);
    expect(plain.agents).toMatchObject([{ id: AGENT, uses: 3, skills: 2 }]);
    expect((await json<Usage>('/api/skills/usage', SALES)).total).toBe(4);
    const boss = await json<Usage>('/api/skills/usage', BOSS);
    expect(boss.total).toBe(7);
    expect(boss.agents).toMatchObject([{ id: AGENT, uses: 7, skills: 4 }]);
  });
});
