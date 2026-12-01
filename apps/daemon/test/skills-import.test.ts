import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { skillSourceRoot } from '@metro-labs/core/skill-source';
import { GitHubSkills } from '../src/claude/github-skills.ts';
import type { OrgSkills } from '../src/claude/org-skills.ts';
import { SkillsImport } from '../src/claude/skills-import.ts';
import { FakeGitHub, SOURCE } from './github-skills-helper.ts';
import { box, FakeSkillsApi, localSkill, orgSkillsFor, runnerLoads, text, type Box } from './org-skills-helper.ts';

const IMPORT = '/api/agents/skills/import';
const boxes: Box[] = [];
afterEach(() => {
  for (const b of boxes.splice(0)) rmSync(b.dir, { recursive: true, force: true });
});

interface Running {
  b: Box;
  api: FakeSkillsApi;
  github: GitHubSkills;
  fakeGitHub: FakeGitHub;
  start: () => OrgSkills;
}

function running(api = new FakeSkillsApi(), b = box()): Running {
  boxes.push(b);
  const fakeGitHub = new FakeGitHub();
  const github = new GitHubSkills({ agents: b.agents, claude: b.claude, request: fakeGitHub.fetch });
  const start = (): OrgSkills => orgSkillsFor(b, api, new SkillsImport({ agents: b.agents, claude: b.claude, api: api.api, github: new GitHubSkills({ agents: b.agents, claude: b.claude, request: fakeGitHub.fetch }) }));
  return { b, api, github, fakeGitHub, start };
}

const folder = (b: Box, name: string): string => join(b.claude, 'skills', name);
const marker = (b: Box): { pending: { name: string; as: string }[]; source: unknown; answer: { refused: { name: string; reason: string }[] } } =>
  JSON.parse(readFileSync(join(b.agents, 'skills-imported.json'), 'utf8')) as ReturnType<typeof marker>;
const imports = (api: FakeSkillsApi): Record<string, unknown>[] => api.asked.filter((asked) => asked.path === IMPORT).map((asked) => asked.body);
const sentNames = (body: Record<string, unknown> | undefined): string[] => ((body?.skills ?? []) as { name: string }[]).map((skill) => skill.name);

function acknowledgeGitHub(b: Box): string {
  const root = skillSourceRoot(b.claude);
  const id = (JSON.parse(readFileSync(join(root, 'pending.json'), 'utf8')) as { id: string }).id;
  writeFileSync(join(root, 'status.json'), JSON.stringify({ generation: id, appliedAt: new Date().toISOString(), shadowed: [] }));
  return id;
}

async function importedOnce(r: Running, org = r.start()): Promise<OrgSkills> {
  await org.sync();
  runnerLoads(r.b);
  await org.sync();
  return org;
}

describe('moving the box skills to the organization', () => {
  test('waits for the first organization set to load, sends every folder but Metro own skills, and removes nothing before the set holding them is loaded', async () => {
    const r = running();
    localSkill(r.b, 'report', 'Do the task.', 'echo hi\n');
    localSkill(r.b, 'notes');
    localSkill(r.b, 'metro');
    localSkill(r.b, 'broken');
    writeFileSync(join(folder(r.b, 'broken'), 'SKILL.md'), 'no front matter\n');
    const org = r.start();
    await org.sync();
    expect(imports(r.api)).toEqual([]);
    runnerLoads(r.b);
    await org.sync();
    expect(imports(r.api).map(sentNames)).toEqual([['notes', 'report']]);
    expect(imports(r.api)[0]?.source).toBeNull();
    const run = ((imports(r.api)[0]?.skills ?? []) as { name: string; files: { path: string; executable: boolean }[] }[])[1]?.files.find((file) => file.path === 'scripts/run.sh');
    expect(run?.executable).toBe(true);
    expect(marker(r.b).pending).toEqual([{ name: 'notes', as: 'notes' }, { name: 'report', as: 'report' }]);
    expect(marker(r.b).answer.refused).toEqual([{ name: 'broken', reason: 'SKILL.md must start with a front matter block between two --- lines.' }]);
    expect(statSync(join(r.b.agents, 'skills-imported.json')).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(join(r.b.root, 'pending.json'), 'utf8'))).toMatchObject({ replaces: ['notes', 'report'] });
    await org.sync();
    expect(existsSync(folder(r.b, 'report'))).toBe(true);
    expect(runnerLoads(r.b).shadowed).toEqual([]);
    await org.sync();
    for (const name of ['report', 'notes']) expect(existsSync(folder(r.b, name))).toBe(false);
    for (const name of ['metro', 'broken']) expect(existsSync(folder(r.b, name))).toBe(true);
    expect(marker(r.b).pending).toEqual([]);
    expect(org.view().imported).toMatchObject({ imported: [{ name: 'notes' }, { name: 'report' }] });
    await org.sync();
    expect(imports(r.api)).toHaveLength(1);
  });

  test('a renamed skill goes once its renamed copy matches, and a folder changed after the move is kept', async () => {
    const r = running();
    r.api.add('report', 'The team version.');
    localSkill(r.b, 'report');
    localSkill(r.b, 'notes');
    const org = await importedOnce(r);
    expect(marker(r.b).pending).toEqual([{ name: 'notes', as: 'notes' }, { name: 'report', as: 'report-agent000001' }]);
    writeFileSync(join(folder(r.b, 'notes'), 'SKILL.md'), text('notes', 'Edited after the move.'));
    expect(runnerLoads(r.b).shadowed).toEqual(['report']);
    await org.sync();
    expect(existsSync(folder(r.b, 'report'))).toBe(false);
    expect(readFileSync(join(folder(r.b, 'notes'), 'SKILL.md'), 'utf8')).toContain('Edited after the move.');
    expect(marker(r.b).pending).toEqual([]);
  });

  test('a crash before the answer is kept loses nothing: the import is sent again and the first answer stands', async () => {
    const r = running();
    localSkill(r.b, 'report');
    r.api.failImport = true;
    await importedOnce(r);
    expect(existsSync(join(r.b.agents, 'skills-imported.json'))).toBe(false);
    expect(existsSync(folder(r.b, 'report'))).toBe(true);
    r.api.failImport = false;
    const first = await r.api.api.fetch('https://api.metro.box/api/agents/skills/import', { method: 'POST', body: JSON.stringify({ skills: [{ name: 'report', files: [{ path: 'SKILL.md', base64: Buffer.from(text('report')).toString('base64'), executable: false }] }], source: null }) });
    expect(first.status).toBe(200);
    writeFileSync(join(folder(r.b, 'report'), 'SKILL.md'), text('report', 'Edited while the box was down.'));
    const org = r.start();
    await org.sync();
    expect(marker(r.b).pending).toEqual([{ name: 'report', as: 'report' }]);
    runnerLoads(r.b);
    await org.sync();
    expect(readFileSync(join(folder(r.b, 'report'), 'SKILL.md'), 'utf8')).toContain('Edited while the box was down.');
  });

  test('a restart after the answer removes the folders once loaded, and a folder already gone is settled', async () => {
    const r = running();
    localSkill(r.b, 'report');
    localSkill(r.b, 'notes');
    await importedOnce(r);
    rmSync(folder(r.b, 'notes'), { recursive: true });
    const again = r.start();
    runnerLoads(r.b);
    await again.sync();
    expect(existsSync(folder(r.b, 'report'))).toBe(false);
    expect(marker(r.b).pending).toEqual([]);
    expect(imports(r.api)).toHaveLength(1);
  });

  test('the box GitHub source moves with its token and is removed only after its empty generation is loaded', async () => {
    const r = running();
    r.api.sourceSkills = ['team-example'];
    await r.github.configure(SOURCE);
    acknowledgeGitHub(r.b);
    const org = await importedOnce(r);
    expect(imports(r.api)[0]?.source).toEqual(SOURCE);
    expect(marker(r.b).source).toEqual({ repository: SOURCE.repository, ref: SOURCE.ref, folder: SOURCE.folder });
    expect(existsSync(join(r.b.agents, 'github-skills.json'))).toBe(true);
    runnerLoads(r.b);
    await org.sync();
    const githubRoot = skillSourceRoot(r.b.claude);
    expect(JSON.parse(readFileSync(join(githubRoot, 'pending.json'), 'utf8'))).toMatchObject({ skills: [], files: [] });
    const restarted = r.start();
    await restarted.sync();
    expect(existsSync(githubRoot)).toBe(true);
    acknowledgeGitHub(r.b);
    await restarted.sync();
    expect(existsSync(githubRoot)).toBe(false);
    expect(existsSync(join(r.b.agents, 'github-skills.json'))).toBe(false);
    expect(marker(r.b).source).toBeNull();
  });

  test('a source the organization could not sync stays on the box', async () => {
    const r = running();
    r.api.sourceStatus = 'error';
    await r.github.configure(SOURCE);
    acknowledgeGitHub(r.b);
    const org = await importedOnce(r);
    expect(marker(r.b).source).toBeNull();
    runnerLoads(r.b);
    await org.sync();
    expect(existsSync(join(r.b.agents, 'github-skills.json'))).toBe(true);
    expect(r.github.configured()?.repository).toBe(SOURCE.repository);
  });
});
