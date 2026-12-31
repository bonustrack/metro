import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { and, eq } from 'drizzle-orm';
import { skillAgents, skillSources, skills } from '@metro-labs/connectors/db/skill-schema';
import { SKILL_LIMITS } from '@metro-labs/connectors/skill-save';
import { SkillStore } from '../src/skill-store.ts';
import { callTool, enrollAgent, MASTER, OWNER, PGLITE_START_MS, startApp, testDb, texts, type TestAgent, type TestApp, type TestDb } from './helpers.ts';
import { addOrganizations, addRevision, addSkill, manifest } from './skills-fixture.ts';

const BOX = 'agent000001';
const OTHER = 'agent000002';
const NOW = Date.parse('2026-12-13T10:00:00.000Z');
const AT = Date.parse('2026-12-05T09:00:00.000Z');
const MIB = 1024 * 1024;

let held: TestDb;
let app: TestApp;
let box: TestAgent;

const noFetch = (): Promise<Response> => Promise.reject(new Error('no vendor in this test'));

const md = (name: string, extra = '', body = 'Do the task.'): string => manifest(name, extra, body).toString('utf8');

async function refusal(args: unknown, token = box.token): Promise<string> {
  const answer = await callTool(app, token, 'skill_save', args);
  expect(answer.isError).toBe(true);
  return texts(answer).join('\n');
}

const revisionOf = async (id: string): Promise<number | undefined> => (await held.db.select({ revision: skills.revision }).from(skills).where(eq(skills.id, id)))[0]?.revision;

async function addGitHubSkill(): Promise<void> {
  await held.db.insert(skillSources).values({ id: 'source00001', owner: OWNER, repository: 'acme/skills', ref: 'main', folder: '', token: 'sealed', createdBy: 'user_01TEST', createdAt: AT });
  await held.db.insert(skills).values({ id: 'skill000005', owner: OWNER, name: 'from-git', description: 'From GitHub', origin: 'github', source: 'source00001', revision: 0, createdBy: 'user_01TEST', createdAt: AT, updatedAt: AT });
  await addRevision(held.db, 'skill000005', OWNER, 1, [{ path: 'SKILL.md', bytes: manifest('from-git') }]);
  await held.db.insert(skillAgents).values({ skill: 'skill000005', agent: BOX, createdBy: 'user_01TEST', createdAt: AT });
}

async function addAgentSkill(id: string, name: string, maker: string, agents: string[]): Promise<void> {
  await addSkill(held.db, { id, name, files: [{ path: 'SKILL.md', bytes: manifest(name) }], agents });
  await held.db.update(skills).set({ origin: 'import', createdBy: maker }).where(eq(skills.id, id));
}

async function restart(limits: Partial<typeof SKILL_LIMITS>): Promise<void> {
  await app.close();
  app = await startApp(held.db, noFetch, { now: () => NOW, skills: new SkillStore(() => held.db, MASTER, { ...SKILL_LIMITS, ...limits }) });
}

beforeAll(async () => {
  held = await testDb();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await addOrganizations(held.db);
  box = await enrollAgent(held.db, BOX);
  await enrollAgent(held.db, OTHER);
  await addSkill(held.db, { id: 'skill000001', name: 'report', files: [{ path: 'SKILL.md', bytes: manifest('report') }], agents: [BOX] });
  app = await startApp(held.db, noFetch, { now: () => NOW });
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await held.close();
});

describe('skills this agent did not make', () => {
  test('a skill a person made on metro.box is refused, even when given to this agent', async () => {
    expect(await refusal({ name: 'report', files: [{ path: 'SKILL.md', text: md('report', '', 'Changed.') }] })).toBe('The skill report was made by a person on metro.box, so only an admin can change it, on the Skills page. Save yours under another name.');
    expect(await revisionOf('skill000001')).toBe(1);
  });

  test('a skill from a GitHub source is refused', async () => {
    await addGitHubSkill();
    expect(await refusal({ name: 'from-git', files: [{ path: 'notes.md', text: 'x' }] })).toBe('The skill from-git comes from a GitHub source, so it changes only in its repository. Save yours under another name.');
    expect(await revisionOf('skill000005')).toBe(1);
  });

  test("another agent's skill is refused, even when given to this agent too", async () => {
    await addAgentSkill('skill000006', 'their-notes', OTHER, [BOX, OTHER]);
    expect(await refusal({ name: 'their-notes', remove: ['SKILL.md'] })).toBe('The skill their-notes belongs to another agent of this organization, so this agent cannot change it. Save yours under another name.');
  });

  test('its own skill that an admin took away is refused', async () => {
    await addAgentSkill('skill000007', 'own-notes', BOX, [OTHER]);
    expect(await refusal({ name: 'own-notes', files: [{ path: 'notes.md', text: 'x' }] })).toBe('An admin took the skill own-notes away from this agent, so it can no longer change it; an admin can give it back on metro.box. Save yours under another name.');
    expect(await held.db.$count(skillAgents, and(eq(skillAgents.skill, 'skill000007'), eq(skillAgents.agent, BOX)))).toBe(0);
  });

  test("Metro's own names are refused", async () => {
    for (const name of ['metro', 'stage', 'memory']) expect(await refusal({ name, files: [{ path: 'SKILL.md', text: md(name) }] })).toBe(`The name ${name} belongs to one of Metro's own skills. Choose another name.`);
    expect(await held.db.$count(skills)).toBe(1);
  });
});

describe('the checks of a page save', () => {
  test('SKILL.md is needed, with its name, a description and no shell line or active key', async () => {
    expect(await refusal({ name: 'weekly', files: [{ path: 'notes.md', text: 'x' }] })).toBe('A skill needs a SKILL.md file at its root.');
    expect(await refusal({ name: 'weekly', remove: ['notes.md'] })).toBe('This organization has no skill named weekly yet. To make it, give its files, SKILL.md included.');
    expect(await refusal({ name: 'weekly', files: [{ path: 'SKILL.md', text: md('other') }] })).toBe('The name in SKILL.md must be weekly, the name of the skill.');
    expect(await refusal({ name: 'weekly', files: [{ path: 'SKILL.md', text: md('weekly', '', 'Run !`ls` first.') }] })).toBe('SKILL.md cannot hold a !` shell line. Skills never run commands when they load.');
    expect(await refusal({ name: 'weekly', files: [{ path: 'SKILL.md', text: md('weekly', 'hooks: {}\n') }] })).toBe('A skill cannot carry hooks or shell settings.');
    expect(await refusal({ name: 'weekly', files: [{ path: 'SKILL.md', text: md('weekly') }, { path: '../escape.sh', text: 'x' }] })).toStartWith('../escape.sh is not a usable file path.');
    expect(await held.db.$count(skills)).toBe(1);
  });

  test('the input is checked at the edge: known keys only, text files only, something to do', async () => {
    expect(await refusal({ name: 'weekly', files: [], mode: 'force' })).toBe('skill_save takes only name, files, remove, revision, not mode.');
    expect(await refusal({ name: 'weekly', files: [{ path: 'notes.md', text: 'x' }], revision: 0 })).toBe('revision must be the revision number the skill tool answered.');
    expect(await refusal({ name: 'weekly', files: [{ path: 'SKILL.md', base64: 'AA==' }] })).toBe('A file takes only path, text, not base64.');
    expect(await refusal({ name: 'weekly', files: [{ path: 'a.bin', text: 'a\u0000b' }] })).toBe('a.bin needs "text", its whole contents, with no NUL character: skill_save saves text files only.');
    expect(await refusal({ name: 'Weekly Report', files: [{ path: 'SKILL.md', text: 'x' }] })).toStartWith('skill_save needs "name", the skill\'s name');
    expect(await refusal({ name: 'weekly' })).toBe('Nothing to save: give "files" to write, or paths to drop in "remove".');
    expect(await refusal({ name: 'weekly', files: [{ path: 'notes.md', text: 'x' }], remove: ['notes.md'] })).toBe('notes.md is in both files and remove. Keep it in one of them.');
    expect(await refusal({ name: 'weekly', files: [{ path: 'SKILL.md', text: 'x'.repeat(3 * MIB + 1) }] })).toBe('One skill_save call carries at most 3 MiB of text. Save the other files in another call: files you do not list are kept.');
  });

  test('SKILL.md holds 256 KiB at most', async () => {
    expect(await refusal({ name: 'weekly', files: [{ path: 'SKILL.md', text: md('weekly', '', 'x'.repeat(256 * 1024)) }] })).toBe('SKILL.md is larger than 256 KiB.');
  });
});

describe('the limits of a page save', () => {
  test("the organization's storage, every revision included", async () => {
    await restart({ usage: MIB });
    expect(await refusal({ name: 'weekly', files: [{ path: 'SKILL.md', text: md('weekly') }, { path: 'big.md', text: 'x'.repeat(MIB) }] })).toBe('The skills of this organization would take more than 1 MiB, every revision included. Delete skills you no longer need.');
    expect(await held.db.$count(skills)).toBe(1);
  });

  test("the agent's number of skills and their size", async () => {
    await restart({ agentSkills: 1 });
    expect(await refusal({ name: 'weekly', files: [{ path: 'SKILL.md', text: md('weekly') }] })).toBe(`Agent ${BOX} would have more than 1 skills.`);
    await restart({ agentBytes: MIB });
    await addAgentSkill('skill000008', 'own-notes', BOX, [BOX, OTHER]);
    expect(await refusal({ name: 'own-notes', files: [{ path: 'big.md', text: 'x'.repeat(MIB) }] })).toBe(`Agent ${BOX} would hold more than 1 MiB of skills.`);
    expect(await revisionOf('skill000008')).toBe(1);
  });
});
