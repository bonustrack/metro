import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { skillGeneration, skillSetHash } from '@metro-labs/core/skill-source';
import { handleClaudeRequest } from '../src/claude/api.ts';
import { GitHubSkills } from '../src/claude/github-skills.ts';
import { auth, TEST_OWNER } from './identity-helper.ts';
import { box, FakeSkillsApi, orgSkillsFor, runnerLoads, type Box } from './org-skills-helper.ts';

const boxes: Box[] = [];
afterEach(() => {
  for (const b of boxes.splice(0)) rmSync(b.dir, { recursive: true, force: true });
});
const made = (): Box => {
  const b = box();
  boxes.push(b);
  return b;
};

const mode = (path: string): number => statSync(path).mode & 0o777;
const pending = (b: Box): { id: string; release: string; skills: { name: string }[] } => JSON.parse(readFileSync(join(b.root, 'pending.json'), 'utf8')) as ReturnType<typeof pending>;

describe('the organization skill set on the box', () => {
  test('is staged as a release Metro owns, readable but never writable by the agent, and offered to the runner', async () => {
    const b = made();
    const api = new FakeSkillsApi();
    api.add('report', 'Do the task.', 'echo hi\n');
    const org = orgSkillsFor(b, api);
    await org.sync();
    const set = api.set();
    const release = join(b.home, 'releases', set);
    expect(pending(b)).toMatchObject({ id: set, release, skills: [{ name: 'report' }] });
    expect(skillGeneration(pending(b)).id).toBe(set);
    expect([mode(b.home), mode(join(b.home, 'releases')), mode(release), mode(join(release, 'report')), mode(join(release, 'report', 'scripts'))]).toEqual([0o755, 0o755, 0o755, 0o755, 0o755]);
    expect([mode(join(release, 'report', 'SKILL.md')), mode(join(release, 'report', 'scripts', 'run.sh'))]).toEqual([0o644, 0o755]);
    expect(readFileSync(join(release, 'report', 'scripts', 'run.sh'), 'utf8')).toBe('echo hi\n');
    expect(mode(join(b.agents, 'org-skills.json'))).toBe(0o600);
    expect(org.view()).toEqual({ set, skills: [{ name: 'report', description: 'The report skill', revision: 1, shadowed: false }], loadedAt: null, problem: null, imported: null });
    const loaded = runnerLoads(b);
    expect(org.view().loadedAt).not.toBeNull();
    expect(loaded.generation).toBe(set);
    await org.sync();
    expect(api.asked.at(-1)?.body).toEqual({ have: set });
    const restarted = orgSkillsFor(b, api);
    await restarted.sync();
    expect(api.asked.at(-1)?.body).toEqual({ have: set });
    expect(restarted.view().set).toBe(set);
  });

  test('nothing is asked while the agent is not enrolled with the box owner', async () => {
    const b = made();
    const api = new FakeSkillsApi();
    await orgSkillsFor(b, api, undefined, null).sync();
    expect(api.asked).toEqual([]);
    expect(existsSync(b.home)).toBe(false);
  });

  test('a failure keeps what the box has, and only agent_key_missing empties it', async () => {
    const b = made();
    const api = new FakeSkillsApi();
    api.add('report');
    const org = orgSkillsFor(b, api);
    await org.sync();
    const set = api.set();
    for (const fail of ['drop' as const, { status: 503, body: { error: 'down' } }, { status: 401, body: { error: 'clock' } }, { status: 200, body: { set: 'a'.repeat(64), skills: [] } }]) {
      api.fail = fail;
      api.add('report', 'Changed.');
      await org.sync();
      expect(org.view()).toMatchObject({ set, problem: expect.any(String) as unknown });
      expect(pending(b).id).toBe(set);
      api.fail = null;
      api.add('report');
    }
    api.fail = { status: 401, body: { error: 'not enrolled', code: 'agent_key_missing' } };
    await org.sync();
    expect(org.view()).toMatchObject({ set: skillSetHash([]), skills: [] });
    expect(pending(b)).toMatchObject({ id: skillSetHash([]), skills: [] });
  });

  test('keeps the current and the previous release, and removes older ones once the runner loaded the current one', async () => {
    const b = made();
    const api = new FakeSkillsApi();
    const org = orgSkillsFor(b, api);
    const sets: string[] = [];
    for (const body of ['One.', 'Two.', 'Three.']) {
      api.add('report', body);
      await org.sync();
      sets.push(api.set());
    }
    expect(readdirSync(join(b.home, 'releases')).sort()).toEqual([...sets].sort());
    runnerLoads(b);
    await org.sync();
    expect(readdirSync(join(b.home, 'releases')).sort()).toEqual([sets[1], sets[2]].sort());
  });

  test('the page reads it with the box skills and an admin syncs it now', async () => {
    const b = made();
    const api = new FakeSkillsApi();
    api.add('report');
    const org = orgSkillsFor(b, api);
    const source = new GitHubSkills({ agents: b.agents, claude: b.claude });
    const server: Server = createServer((req, res) => {
      if (!handleClaudeRequest(req, res, { dir: () => b.claude, skillSource: source, orgSkills: org })) res.writeHead(404).end();
    });
    const port = 10000 + Math.floor(Math.random() * 19000);
    await new Promise<void>((resolve) => {
      server.listen(port, '127.0.0.1', resolve);
    });
    try {
      const call = async (method: string, path: string, role: 'admin' | 'member'): Promise<Response> => fetch(`http://127.0.0.1:${String(port)}/api/claude/${path}`, { method, headers: { authorization: await auth(TEST_OWNER, role) } });
      expect(((await (await call('GET', 'skills', 'member')).json()) as { org: unknown }).org).toEqual({ set: null, skills: [], loadedAt: null, problem: null, imported: null });
      expect((await call('POST', 'skills/sync', 'member')).status).toBe(403);
      const synced = (await (await call('POST', 'skills/sync', 'admin')).json()) as { org: { set: string } };
      expect(synced.org.set).toBe(api.set());
      expect(((await (await call('GET', 'skills', 'member')).json()) as { org: { skills: unknown[] } }).org.skills).toHaveLength(1);
    } finally {
      server.close();
    }
  });
});
