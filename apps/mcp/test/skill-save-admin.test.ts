import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { memberships } from '@metro-labs/connectors/db/member-schema';
import { skillAgents, skillRevisions, skills, skillSources } from '@metro-labs/connectors/db/skill-schema';
import { callTool, enrollAgent, OWNER, PGLITE_START_MS, startApp, STRANGER, testDb, texts, type TestApp, type TestDb } from './helpers.ts';
import { BOSS, memberKey, seedPeople, SEATS } from './member-fixture.ts';
import { addOrganizations, addSkill, callSkill, listTools, manifest, textOf } from './skills-fixture.ts';

const BOX = 'agent000001';
const PAGE = 'skill000001';
const NOW = Date.parse('2026-12-31T10:00:00.000Z');
const md = (name: string, body = 'Do the task.'): string => manifest(name, '', body).toString('utf8');

let held: TestDb;
let app: TestApp;
let boss = '';

const noFetch = (): Promise<Response> => Promise.reject(new Error('no vendor in this test'));

const save = (args: unknown): ReturnType<typeof callTool> => callTool(app, boss, 'skill_save', args);

async function refusal(args: unknown): Promise<string> {
  const answer = await save(args);
  expect(answer.isError).toBe(true);
  return texts(answer).join('\n');
}

async function skillRow(name: string, owner = OWNER): Promise<typeof skills.$inferSelect> {
  const row = (await held.db.select().from(skills).where(eq(skills.name, name))).find((one) => one.owner === owner);
  if (row === undefined) throw new Error(`no skill ${name}`);
  return row;
}

beforeAll(async () => {
  held = await testDb();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await addOrganizations(held.db);
  await seedPeople(held.db);
  await enrollAgent(held.db, BOX);
  await addSkill(held.db, { id: PAGE, name: 'report', files: [{ path: 'SKILL.md', bytes: manifest('report') }, { path: 'notes.md', bytes: Buffer.from('one\n') }], agents: [BOX] });
  boss = (await memberKey(held.db, BOSS)).key;
  app = await startApp(held.db, noFetch, { now: () => NOW });
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await held.close();
});

describe("an admin's own key", () => {
  test('lists skill_save in words for a person, and the skill tool points to it', async () => {
    const tools = await listTools(app, boss);
    expect(tools.find((tool) => tool.name === 'skill_save')?.description).toStartWith('Save a skill of your organization in Metro');
    expect(tools.find((tool) => tool.name === 'skill')?.description).toContain('save it with skill_save.');
  });

  test('makes a skill as a page save does: by this person, given to no agent, and loads at once', async () => {
    const answer = await save({ name: 'push', files: [{ path: 'SKILL.md', text: md('push', 'Ship it.') }] });
    expect(answer.structuredContent).toMatchObject({ name: 'push', revision: 1, created: true, changed: true });
    expect(texts(answer)[0]).toStartWith('Saved the new skill push, revision 1, as you. It is given to no agent yet');
    const row = await skillRow('push');
    expect(row).toMatchObject({ owner: OWNER, origin: 'page', createdBy: BOSS, revision: 1 });
    expect(await held.db.$count(skillAgents, eq(skillAgents.skill, row.id))).toBe(0);
    expect(await held.db.select().from(skillRevisions).where(eq(skillRevisions.skill, row.id))).toMatchObject([{ revision: 1, createdBy: BOSS, createdAt: NOW }]);
    expect(textOf(await callSkill(app, boss, 'skill', { name: 'push' }))).toContain('Ship it.');
  });

  test('changes a skill made on the page, names who did it, and keeps the other files and the agents', async () => {
    const answer = await save({ name: 'report', revision: 1, files: [{ path: 'SKILL.md', text: md('report', 'Changed.') }] });
    expect(answer.structuredContent).toMatchObject({ revision: 2, created: false, changed: true, files: [{ path: 'SKILL.md' }, { path: 'notes.md', size: 4 }] });
    expect((await held.db.select().from(skillRevisions).where(eq(skillRevisions.skill, PAGE))).map((row) => row.createdBy)).toContain(BOSS);
    expect((await held.db.select().from(skillAgents).where(eq(skillAgents.skill, PAGE))).map((row) => row.agent)).toEqual([BOX]);
  });

  test("changes an agent's skill, which stays that agent's", async () => {
    await held.db.update(skills).set({ origin: 'import', createdBy: BOX }).where(eq(skills.id, PAGE));
    expect((await save({ name: 'report', revision: 1, files: [{ path: 'notes.md', text: 'two\n' }] })).structuredContent).toMatchObject({ revision: 2 });
    expect(await skillRow('report')).toMatchObject({ origin: 'import', createdBy: BOX });
  });

  test('reads SKILL.md whole, front matter included, before rewriting it', async () => {
    expect(textOf(await callSkill(app, boss, 'skill_file', { name: 'report', path: 'SKILL.md', revision: 1 }))).toBe(md('report'));
    expect((await listTools(app, boss)).find((tool) => tool.name === 'skill_save')?.description).toContain('read it whole with skill_file');
  });

  test('never overwrites a skill it did not read, or one that changed since', async () => {
    const files = [{ path: 'notes.md', text: 'two\n' }];
    expect(await refusal({ name: 'report', files })).toBe('The skill report already exists, at revision 1. Load it with skill first, then pass the revision it answers to change it.');
    await save({ name: 'report', revision: 1, files });
    expect(await refusal({ name: 'report', revision: 1, files: [{ path: 'notes.md', text: 'three\n' }] })).toBe('The skill report changed since revision 1: it is now at revision 2. Load it again with skill, then make your change on that revision.');
    expect((await skillRow('report')).revision).toBe(2);
  });

  test("is refused a GitHub skill and Metro's own names", async () => {
    await held.db.insert(skillSources).values({ id: 'source00001', owner: OWNER, repository: 'acme/skills', ref: 'main', folder: '', token: 'sealed', createdBy: 'user_01TEST', createdAt: NOW });
    await held.db.update(skills).set({ origin: 'github', source: 'source00001' }).where(eq(skills.id, PAGE));
    expect(await refusal({ name: 'report', revision: 1, files: [{ path: 'notes.md', text: 'x' }] })).toStartWith('The skill report comes from a GitHub source');
    expect(await refusal({ name: 'metro', files: [{ path: 'SKILL.md', text: md('metro') }] })).toStartWith("The name metro belongs to one of Metro's own skills.");
  });

  test("never touches another organization's skill of the same name", async () => {
    await addSkill(held.db, { id: 'skill000009', name: 'push', owner: STRANGER, files: [{ path: 'SKILL.md', bytes: manifest('push') }], agents: [] });
    expect((await save({ name: 'push', files: [{ path: 'SKILL.md', text: md('push', 'Ours.') }] })).structuredContent).toMatchObject({ created: true });
    expect((await skillRow('push', STRANGER)).revision).toBe(1);
  });

  test('stops saving as soon as the person is no longer an admin', async () => {
    await held.db.update(memberships).set({ role: 'member' }).where(eq(memberships.id, SEATS[BOSS] ?? ''));
    expect((await listTools(app, boss)).map((tool) => tool.name)).not.toContain('skill_save');
  });
});
