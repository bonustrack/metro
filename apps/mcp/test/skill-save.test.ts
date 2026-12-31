import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { log } from '@metro-labs/core/log';
import { createAgentToken } from '@metro-labs/connectors/db/agent-tokens';
import { skillAgents, skillBlobs, skillRevisions, skills } from '@metro-labs/connectors/db/skill-schema';
import { openSkillBlob, revisionFiles } from '@metro-labs/connectors/db/skills';
import { callTool, enrollAgent, MASTER, OWNER, PGLITE_START_MS, rpc, startApp, testDb, texts, type TestAgent, type TestApp, type TestDb } from './helpers.ts';
import { memberKey, seedPeople, PLAIN } from './member-fixture.ts';
import { addOrganizations, addRemote, addSkill, callSkill, listTools, manifest, textOf } from './skills-fixture.ts';

const BOX = 'agent000001';
const OTHER = 'agent000002';
const NOW = Date.parse('2026-12-13T10:00:00.000Z');
const SKILL_MD = manifest('weekly-report', '', 'Write the weekly report with scripts/report.py.').toString('utf8');

let held: TestDb;
let app: TestApp;
let box: TestAgent;
let other: TestAgent;

const noFetch = (): Promise<Response> => Promise.reject(new Error('no vendor in this test'));

const save = (token: string, args: unknown): ReturnType<typeof callTool> => callTool(app, token, 'skill_save', args);

async function skillRow(name: string): Promise<typeof skills.$inferSelect> {
  const [row] = await held.db.select().from(skills).where(eq(skills.name, name));
  if (row === undefined) throw new Error(`no skill ${name}`);
  return row;
}

const pathsOf = async (skill: string, revision: number): Promise<string[]> => (await revisionFiles(held.db, skill, revision)).map((file) => file.path);

beforeAll(async () => {
  held = await testDb();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await addOrganizations(held.db);
  box = await enrollAgent(held.db, BOX);
  other = await enrollAgent(held.db, OTHER);
  await addSkill(held.db, { id: 'skill000001', name: 'report', files: [{ path: 'SKILL.md', bytes: manifest('report') }], agents: [BOX] });
  app = await startApp(held.db, noFetch, { now: () => NOW });
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await held.close();
});

describe('saving a new skill', () => {
  test('makes it as this agent, given to this agent only, sealed like a page save, and answers its revision and files', async () => {
    const answer = await save(box.token, { name: 'weekly-report', files: [{ path: 'SKILL.md', text: SKILL_MD }, { path: 'scripts/report.py', text: 'print(1)\n' }] });
    expect(answer.isError).toBeUndefined();
    expect(answer.structuredContent).toEqual({ name: 'weekly-report', revision: 1, created: true, changed: true, message: expect.stringContaining('given to this agent only') as unknown, files: [{ path: 'SKILL.md', size: Buffer.byteLength(SKILL_MD) }, { path: 'scripts/report.py', size: 9 }] });
    expect(texts(answer)[0]).toContain('in the "/" list of metro.box chats, right away');
    const row = await skillRow('weekly-report');
    expect(row).toMatchObject({ owner: OWNER, origin: 'import', source: null, createdBy: BOX, revision: 1, description: 'The weekly-report skill', createdAt: NOW });
    expect(await held.db.select().from(skillAgents).where(eq(skillAgents.skill, row.id))).toEqual([{ skill: row.id, agent: BOX, createdBy: BOX, createdAt: NOW }]);
    expect(await held.db.select().from(skillRevisions).where(eq(skillRevisions.skill, row.id))).toEqual([{ skill: row.id, revision: 1, size: Buffer.byteLength(SKILL_MD) + 9, createdBy: null, createdAt: NOW }]);
    const root = (await revisionFiles(held.db, row.id, 1)).find((file) => file.path === 'SKILL.md');
    const [blob] = await held.db.select().from(skillBlobs).where(eq(skillBlobs.sha256, root?.sha256 ?? ''));
    expect(blob?.body.startsWith('v1.')).toBe(true);
    expect(blob?.body).not.toContain('weekly');
    expect((await openSkillBlob(held.db, MASTER, OWNER, root?.sha256 ?? '')).toString('utf8')).toBe(SKILL_MD);
  });

  test('is listed and loaded by skill at once for this agent, never for another agent', async () => {
    await held.db.insert(skillAgents).values({ skill: 'skill000001', agent: OTHER, createdBy: 'user_01TEST', createdAt: NOW });
    await save(box.token, { name: 'weekly-report', files: [{ path: 'SKILL.md', text: SKILL_MD }] });
    const load = (await listTools(app, box.token)).find((tool) => tool.name === 'skill');
    expect(load?.description).toContain('report: The report skill\nweekly-report: The weekly-report skill');
    expect(textOf(await callSkill(app, box.token, 'skill', { name: 'weekly-report' }))).toStartWith('Skill weekly-report, revision 1, from metro.box.\n\nWrite the weekly report');
    expect((await listTools(app, other.token)).find((tool) => tool.name === 'skill')?.description).not.toContain('weekly-report');
    expect((await callSkill(app, other.token, 'skill', { name: 'weekly-report' })).isError).toBe(true);
  });

  test('logs one line with the agent, the skill, the revision, the file count and the outcome, never a file', async () => {
    const info = spyOn(log, 'info');
    try {
      await save(box.token, { name: 'weekly-report', files: [{ path: 'SKILL.md', text: SKILL_MD }, { path: 'notes.md', text: 'private words' }] });
      await save(box.token, { name: 'report', files: [{ path: 'SKILL.md', text: 'private words' }] });
      const lines = info.mock.calls.filter((call) => String(call[1]).startsWith('mcp: a skill save') || String(call[1]).startsWith('mcp: a skill was saved'));
      expect(lines.map((call) => call[0])).toEqual([
        { agent: BOX, skill: 'weekly-report', files: 2, revision: 1, outcome: 'created' },
        { agent: BOX, skill: 'report', files: 1, revision: null, outcome: 'refused' },
      ]);
      expect(JSON.stringify(info.mock.calls)).not.toContain('private words');
    } finally {
      info.mockRestore();
    }
  });
});

describe('changing a skill this agent made', () => {
  test('writes the listed files, keeps the others, drops the removed ones, and keeps every revision', async () => {
    await save(box.token, { name: 'weekly-report', files: [{ path: 'SKILL.md', text: SKILL_MD }, { path: 'notes.md', text: 'one\n' }, { path: 'scripts/report.py', text: 'print(1)\n' }] });
    const answer = await save(box.token, { name: 'weekly-report', files: [{ path: 'notes.md', text: 'two\n' }, { path: 'templates/mail.md', text: 'Hello\n' }], remove: ['scripts/report.py', 'gone.md'] });
    expect(answer.structuredContent).toMatchObject({ name: 'weekly-report', revision: 2, created: false, changed: true, files: [{ path: 'SKILL.md' }, { path: 'notes.md', size: 4 }, { path: 'templates/mail.md', size: 6 }] });
    const row = await skillRow('weekly-report');
    expect(row.revision).toBe(2);
    expect(await pathsOf(row.id, 1)).toEqual(['SKILL.md', 'notes.md', 'scripts/report.py']);
    expect(await pathsOf(row.id, 2)).toEqual(['SKILL.md', 'notes.md', 'templates/mail.md']);
    const [one, two] = [await revisionFiles(held.db, row.id, 1), await revisionFiles(held.db, row.id, 2)];
    expect(two.find((file) => file.path === 'SKILL.md')?.sha256).toBe(one.find((file) => file.path === 'SKILL.md')?.sha256);
    expect(textOf(await callSkill(app, box.token, 'skill_file', { name: 'weekly-report', path: 'notes.md', revision: 2 }))).toBe('two\n');
  });

  test('the same files make no new revision, and a description change shows in the list', async () => {
    await save(box.token, { name: 'weekly-report', files: [{ path: 'SKILL.md', text: SKILL_MD }] });
    const same = await save(box.token, { name: 'weekly-report', files: [{ path: 'SKILL.md', text: SKILL_MD }] });
    expect(same.structuredContent).toMatchObject({ revision: 1, created: false, changed: false });
    expect(texts(same)[0]).toStartWith('The skill weekly-report already holds exactly these files, so nothing changed: it stays at revision 1.');
    await save(box.token, { name: 'weekly-report', files: [{ path: 'SKILL.md', text: SKILL_MD.replace('The weekly-report skill', 'Writes the Monday report') }] });
    expect((await skillRow('weekly-report')).description).toBe('Writes the Monday report');
    expect((await listTools(app, box.token)).find((tool) => tool.name === 'skill')?.description).toContain('weekly-report: Writes the Monday report');
  });

  test('a skill moved from its box is its own: it changes, and a rewritten script keeps its executable mark', async () => {
    await addSkill(held.db, { id: 'skill000002', name: 'deploy', files: [{ path: 'SKILL.md', bytes: manifest('deploy') }, { path: 'run.sh', bytes: Buffer.from('echo one\n'), executable: true }], agents: [BOX] });
    await held.db.update(skills).set({ origin: 'import', createdBy: BOX }).where(eq(skills.id, 'skill000002'));
    const answer = await save(box.token, { name: 'deploy', files: [{ path: 'run.sh', text: 'echo two\n' }] });
    expect(answer.structuredContent).toMatchObject({ revision: 2, changed: true });
    expect((await revisionFiles(held.db, 'skill000002', 2)).find((file) => file.path === 'run.sh')?.executable).toBe(true);
  });
});

describe('who may save', () => {
  test('an access key with connectors saves for its own agent, with or without a server; a key with memory only cannot', async () => {
    const remote = await addRemote(held.db, 'remote00001');
    expect((await listTools(app, remote.key)).map((tool) => tool.name)).toContain('skill_save');
    expect((await save(remote.key, { name: 'laptop-notes', files: [{ path: 'SKILL.md', text: manifest('laptop-notes').toString('utf8') }] })).isError).toBeUndefined();
    expect((await held.db.select().from(skillAgents).where(eq(skillAgents.skill, (await skillRow('laptop-notes')).id))).map((row) => row.agent)).toEqual(['remote00001']);
    const boxKey = await createAgentToken(held.db, { owner: OWNER, agent: BOX, label: 'Laptop', createdBy: 'user_01TEST', now: NOW });
    expect((await save(boxKey.token, { name: 'box-notes', files: [{ path: 'SKILL.md', text: manifest('box-notes').toString('utf8') }] })).structuredContent).toMatchObject({ created: true });
    expect((await skillRow('box-notes')).createdBy).toBe(BOX);
    const memoryOnly = await createAgentToken(held.db, { owner: OWNER, agent: 'remote00001', label: 'Memory', createdBy: 'user_01TEST', now: NOW, scopes: ['memory'] });
    expect((await listTools(app, memoryOnly.token)).map((tool) => tool.name)).toEqual(['memory']);
    const refused = (await (await rpc(app, memoryOnly.token, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'skill_save', arguments: { name: 'x' } } })).json()) as { error?: { message: string } };
    expect(refused.error?.message).toBe('Unknown tool: skill_save. This access key may use only the memory tool.');
  });

  test("the own key of a member who is not an admin never lists or runs it", async () => {
    await seedPeople(held.db);
    const { key } = await memberKey(held.db, PLAIN);
    expect((await listTools(app, key)).map((tool) => tool.name)).not.toContain('skill_save');
    const answer = (await (await rpc(app, key, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'skill_save', arguments: { name: 'mine', files: [{ path: 'SKILL.md', text: manifest('mine').toString('utf8') }] } } })).json()) as { error?: { code: number; message: string } };
    expect(answer.error?.code).toBe(-32602);
    expect(answer.error?.message).toStartWith('Unknown tool: skill_save.');
    expect(await held.db.$count(skills)).toBe(1);
  });

  test('the tool is marked for every box to forward, writes, and is not destructive', async () => {
    const tool = (await listTools(app, box.token)).find((one) => one.name === 'skill_save');
    expect(tool?._meta).toEqual({ 'box.metro/forward': true });
    expect(tool?.annotations).toEqual({ title: 'Save a skill', readOnlyHint: false, destructiveHint: false, openWorldHint: false });
    expect(tool?.description.length).toBeLessThan(2048);
  });
});
