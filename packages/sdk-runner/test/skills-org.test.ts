import { afterEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { orgSkillsRoot, skillGeneration, skillSetHash, type SkillActivation, type SkillGeneration } from '@metro-labs/core/skill-source';
import { skillDirectories } from '../src/skill-roots.js';
import { SkillsRefresh } from '../src/skills.js';
import { currentSkills } from '../src/skills-files.js';
import { until } from './skills-helper.js';

interface OrgSkill { name: string; body?: string; script?: string }

const dirs: string[] = [];
const closing: { close(): void }[] = [];
afterEach(() => {
  for (const item of closing.splice(0)) item.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const sha = (bytes: string): string => createHash('sha256').update(bytes).digest('hex');
const text = (name: string, body = 'Do the task.'): string => `---\nname: ${name}\ndescription: The ${name} skill\n---\n${body}\n`;

function fixture(): { dir: string; claude: string; root: string; releases: string } {
  const dir = mkdtempSync('/tmp/sdk-org-skills-');
  dirs.push(dir);
  const claude = join(dir, 'claude');
  return { dir, claude, root: orgSkillsRoot(claude), releases: join(dir, 'metro', 'skills', 'releases') };
}

function stageOrg(f: ReturnType<typeof fixture>, skills: OrgSkill[], replaces?: string[]): SkillGeneration {
  const files = skills.flatMap((skill) => [
    { path: `${skill.name}/SKILL.md`, bytes: text(skill.name, skill.body), executable: false },
    ...(skill.script === undefined ? [] : [{ path: `${skill.name}/scripts/run.sh`, bytes: skill.script, executable: true }]),
  ]);
  const id = skillSetHash(skills.map((skill) => ({ name: skill.name, revision: 1, files: files.filter((file) => file.path.startsWith(`${skill.name}/`)).map((file) => ({ path: file.path, sha256: sha(file.bytes), executable: file.executable })) })));
  const release = join(f.releases, id);
  for (const file of files) {
    mkdirSync(join(release, file.path, '..'), { recursive: true, mode: 0o755 });
    writeFileSync(join(release, file.path), file.bytes, { mode: file.executable ? 0o755 : 0o644 });
  }
  mkdirSync(release, { recursive: true });
  const generation = skillGeneration({
    id, source: null, createdAt: new Date().toISOString(), release,
    skills: skills.map((skill) => ({ name: skill.name, description: `The ${skill.name} skill` })),
    files: files.map((file) => ({ path: file.path, size: Buffer.byteLength(file.bytes), sha256: sha(file.bytes), ...(file.executable ? { executable: true } : {}) })),
    ...(replaces === undefined ? {} : { replaces }),
  });
  mkdirSync(f.root, { recursive: true });
  writeFileSync(join(f.root, 'pending.json'), JSON.stringify(generation));
  return generation;
}

const activation = (root: string): SkillActivation => JSON.parse(readFileSync(join(root, 'status.json'), 'utf8')) as SkillActivation;

function refresh(f: ReturnType<typeof fixture>, reload: () => Promise<unknown> = async () => undefined): SkillsRefresh {
  const made = new SkillsRefresh(f.root, f.claude, 200);
  closing.push(made);
  made.start({ safe: () => true, reload, wake: () => undefined });
  return made;
}

test('an organization set loads through links into its release, which the runner never writes', async () => {
  const f = fixture();
  const set = stageOrg(f, [{ name: 'report', script: 'echo hi\n' }, { name: 'notes' }]);
  chmodSync(join(f.releases, set.id), 0o555);
  const skills = refresh(f);
  await until(() => !skills.busy && existsSync(join(f.root, 'status.json')) && activation(f.root).generation === set.id);
  expect(readdirSync(join(f.releases, set.id)).sort()).toEqual(['notes', 'report']);
  const visible = join(f.root, '.claude', 'skills');
  expect(readlinkSync(join(visible, 'report'))).toBe(join(f.releases, set.id, 'report'));
  expect(readFileSync(join(visible, 'report', 'SKILL.md'), 'utf8')).toContain('Do the task.');
  expect(currentSkills(f.root)).toStartWith(`../releases/${set.id}/visible-`);
  chmodSync(join(f.releases, set.id), 0o755);
});

test('a local skill hides the organization one, unless the set says it replaces it, and a missing release keeps what is loaded', async () => {
  const f = fixture();
  mkdirSync(join(f.claude, 'skills', 'report'), { recursive: true });
  writeFileSync(join(f.claude, 'skills', 'report', 'SKILL.md'), text('report', 'Local.'));
  const first = stageOrg(f, [{ name: 'report' }]);
  const skills = refresh(f);
  await until(() => !skills.busy && existsSync(join(f.root, 'status.json')) && activation(f.root).generation === first.id);
  expect(activation(f.root).shadowed).toEqual(['report']);
  expect(existsSync(join(f.root, '.claude', 'skills', 'report'))).toBe(false);
  stageOrg(f, [{ name: 'report' }], ['report']);
  skills.check();
  await until(() => !skills.busy && activation(f.root).shadowed.length === 0);
  expect(activation(f.root).generation).toBe(first.id);
  expect(existsSync(join(f.root, '.claude', 'skills', 'report', 'SKILL.md'))).toBe(true);
  const loaded = currentSkills(f.root);
  const gone = stageOrg(f, [{ name: 'other' }]);
  rmSync(join(f.releases, gone.id), { recursive: true });
  skills.check();
  await until(() => !skills.busy && activation(f.root).problem !== null);
  expect(activation(f.root).generation).toBe(first.id);
  expect(currentSkills(f.root)).toBe(loaded);
});

test('a failed reload of an organization set restores the previous one', async () => {
  const f = fixture();
  const first = stageOrg(f, [{ name: 'report' }]);
  let fail = false;
  const skills = refresh(f, async () => { if (fail) { fail = false; throw new Error('fixture'); } });
  await until(() => !skills.busy && existsSync(join(f.root, 'status.json')) && activation(f.root).generation === first.id);
  const before = currentSkills(f.root);
  fail = true;
  stageOrg(f, [{ name: 'report', body: 'Changed.' }]);
  skills.check();
  await until(() => !skills.busy && activation(f.root).problem !== null);
  expect(activation(f.root).generation).toBe(first.id);
  expect(currentSkills(f.root)).toBe(before);
});

test('the organization folder is the only skill root, even while an old GitHub folder is still on disk', () => {
  const f = fixture();
  expect(skillDirectories(f.claude)).toEqual([orgSkillsRoot(f.claude)]);
  mkdirSync(join(f.claude, 'metro-github', '.claude', 'skills'), { recursive: true });
  expect(skillDirectories(f.claude)).toEqual([orgSkillsRoot(f.claude)]);
});

test('a GitHub generation, which names no release, is refused and keeps what is loaded', async () => {
  const f = fixture();
  const first = stageOrg(f, [{ name: 'report' }]);
  const skills = refresh(f);
  await until(() => !skills.busy && existsSync(join(f.root, 'status.json')) && activation(f.root).generation === first.id);
  const loaded = currentSkills(f.root);
  const github = { ...stageOrg(f, [{ name: 'other' }]), release: undefined, source: { repository: 'example/skills', ref: 'main', folder: 'skills', repositoryId: 42, commit: 'a'.repeat(40) } };
  writeFileSync(join(f.root, 'pending.json'), JSON.stringify(github));
  skills.check();
  await until(() => !skills.busy && activation(f.root).problem !== null);
  expect(activation(f.root).problem).toContain('previous skills are kept');
  expect(activation(f.root).generation).toBe(first.id);
  expect(currentSkills(f.root)).toBe(loaded);
});
