import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.js';
import { configurePlatform, memoryKeyValue } from '../src/platform.js';
import { fetchSkillsUsage, fetchSkillUsage, toSkillsUsage, toSkillUsage, type DayUses, type SkillsUsage, type SkillUsage } from '../src/api/skill-usage.js';
import { installTestAccount } from './account-fixture.js';

const BASE = 'https://api.metro.box/api/skills';
const realFetch = globalThis.fetch;
const SKILL = 'sK1_xYz9Qw0';
const AGENT = 'aG3_xYz9Qw0';
const SINCE = '2026-11-29T00:00:00.000Z';
const AT = '2026-12-05T09:30:00.000Z';
const CREATED = '2026-10-01T12:00:00.000Z';

let urls: string[] = [];

function serve(body: unknown, status = 200): void {
  urls = [];
  globalThis.fetch = ((url: string) => {
    urls.push(url);
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  }) as unknown as typeof fetch;
}

const PER_DAY: DayUses[] = [{ day: '2026-12-04', uses: 0 }, { day: '2026-12-05', uses: 3 }];

const OVERVIEW: SkillsUsage = {
  days: 7,
  since: SINCE,
  total: 3,
  perDay: PER_DAY,
  skills: [
    { id: SKILL, name: 'write-as-less', uses: 3, lastUsedAt: AT, agents: 1, createdAt: CREATED },
    { id: 'nEw_xYz9Qw0', name: 'release-notes', uses: 0, lastUsedAt: null, agents: 0, createdAt: CREATED },
  ],
  builtins: [
    { id: 'metro:stage', name: 'stage', uses: 2, lastUsedAt: AT, agents: 1 },
    { id: 'metro:memory', name: 'memory', uses: 0, lastUsedAt: null, agents: 0 },
  ],
  agents: [{ id: AGENT, name: 'Emma', uses: 3, skills: 1 }],
};

const DETAIL: SkillUsage = {
  days: 30,
  since: SINCE,
  total: 3,
  perDay: PER_DAY,
  agents: [{ id: AGENT, name: 'Emma', uses: 3, lastUsedAt: AT }],
  recent: [
    { id: 'uSe_xYz9Qw0', at: AT, agent: AGENT, agentName: 'Emma', by: 'person', thread: 'chat', origin: 'box', revision: 4 },
    { id: 'uSe_xYz9Qw1', at: AT, agent: AGENT, agentName: null, by: 'model', thread: null, origin: 'key', revision: 3 },
  ],
};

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

describe('reading how skills are used', () => {
  test('the overview is read as the route sends it', () => {
    expect(toSkillsUsage(OVERVIEW)).toEqual(OVERVIEW);
  });

  test("an api from before Metro's own skills were counted reads as none of them used", () => {
    const { builtins: _builtins, ...older } = OVERVIEW;
    expect(toSkillsUsage(older).builtins).toEqual([]);
    expect(toSkillsUsage({ ...OVERVIEW, builtins: [{ id: '', name: 'x' }, { id: 'metro:stage' }, null] }).builtins).toEqual([]);
  });

  test("a skill's usage is read as the route sends it", () => {
    expect(toSkillUsage(DETAIL)).toEqual(DETAIL);
  });

  test('broken rows are dropped and odd values get safe defaults', () => {
    const usage = toSkillsUsage({
      ...OVERVIEW,
      total: -4,
      perDay: [{ day: 'Monday', uses: 1 }, { day: '2026-12-05', uses: 2.7 }],
      skills: [{ id: SKILL, name: 'x', uses: 'many', lastUsedAt: 'soon', agents: -1, createdAt: CREATED }, { id: '', name: 'y', createdAt: CREATED }, { id: 'nOdate', name: 'z' }],
      agents: [{ name: 'no id' }, { id: AGENT, name: '', uses: 1, skills: 1 }],
    });
    expect(usage.total).toBe(0);
    expect(usage.perDay).toEqual([{ day: '2026-12-05', uses: 2 }]);
    expect(usage.skills).toEqual([{ id: SKILL, name: 'x', uses: 0, lastUsedAt: null, agents: 0, createdAt: CREATED }]);
    expect(usage.agents).toEqual([{ id: AGENT, name: null, uses: 1, skills: 1 }]);
    const detail = toSkillUsage({ ...DETAIL, agents: [{ id: AGENT, uses: 1 }], recent: [{ id: 'u', at: AT, agent: AGENT, by: 'someone', thread: 'side', origin: 'elsewhere', revision: 'x' }, { id: 'v', agent: AGENT }] });
    expect(detail.agents).toEqual([]);
    expect(detail.recent).toEqual([{ id: 'u', at: AT, agent: AGENT, agentName: null, by: 'model', thread: null, origin: 'box', revision: 0 }]);
  });

  test('an answer without its range or days is refused', () => {
    for (const bad of [null, [], { ...OVERVIEW, days: 14 }, { ...OVERVIEW, since: 'yesterday' }, { ...OVERVIEW, perDay: null }]) expect(() => toSkillsUsage(bad)).toThrow('unexpected response');
    expect(() => toSkillUsage({ ...DETAIL, days: '30' })).toThrow('unexpected response');
  });

  test('the fetchers ask api.metro.box for the range', async () => {
    serve(OVERVIEW);
    expect((await fetchSkillsUsage(7)).total).toBe(3);
    expect(urls).toEqual([`${BASE}/usage?days=7`]);
    serve(DETAIL);
    expect((await fetchSkillUsage(SKILL, 30)).recent).toHaveLength(2);
    expect(urls).toEqual([`${BASE}/${SKILL}/usage?days=30`]);
  });

  test('a refusal is an error, never an empty usage', async () => {
    serve({ error: 'days must be 7 or 30.' }, 400);
    await expect(fetchSkillsUsage(30)).rejects.toThrow();
    serve({ error: 'Not found' }, 404);
    await expect(fetchSkillUsage(SKILL, 7)).rejects.toThrow();
  });
});
