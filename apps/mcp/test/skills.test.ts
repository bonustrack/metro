import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { eq } from 'drizzle-orm';
import { log } from '@metro-labs/core/log';
import { createAgentToken } from '@metro-labs/connectors/db/agent-tokens';
import { skillUses } from '@metro-labs/connectors/db/schema';
import { skillAgents } from '@metro-labs/connectors/db/skill-schema';
import { enrollAgent, OWNER, PGLITE_START_MS, rpc, startApp, STRANGER, testDb, type TestAgent, type TestApp, type TestDb } from './helpers.ts';
import { addOrganizations, addRemote, addRevision, addSkill, callSkill, listTools, manifest, textOf, usesOf } from './skills-fixture.ts';

const BOX = 'agent000001';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe]);
const NOW = Date.parse('2026-12-05T10:00:00.000Z');

let held: TestDb;
let app: TestApp;
let box: TestAgent;

const noFetch = (): Promise<Response> => Promise.reject(new Error('no vendor in this test'));

beforeAll(async () => {
  held = await testDb();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await addOrganizations(held.db);
  box = await enrollAgent(held.db, BOX);
  await addSkill(held.db, {
    id: 'skill000001',
    name: 'report',
    files: [
      { path: 'SKILL.md', bytes: manifest('report', 'argument-hint: "[month]"\n', 'Write the report for $ARGUMENTS.\nRun scripts/run.sh.') },
      { path: 'scripts/run.sh', bytes: Buffer.from('echo report\n'), executable: true },
      { path: 'logo.png', bytes: PNG },
    ],
    agents: [BOX],
  });
  await addSkill(held.db, { id: 'skill000002', name: 'deploy', files: [{ path: 'SKILL.md', bytes: manifest('deploy', 'disable-model-invocation: true\n', 'Deploy only when a person asks.') }], agents: [BOX] });
  await addSkill(held.db, { id: 'skill000003', name: 'notes', files: [{ path: 'SKILL.md', bytes: manifest('notes', '', 'Keep notes.') }], agents: [BOX] });
  app = await startApp(held.db, noFetch, { now: () => NOW });
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await held.close();
});

describe('which agents get the skill tools', () => {
  test('an agent with skills gets skill and skill_file after the connector tools, read-only, with skill always loaded', async () => {
    const tools = await listTools(app, box.token);
    expect(tools.map((tool) => tool.name)).toEqual(['tool_search', 'tool_call', 'list_connectors', 'skill', 'skill_file', 'skill_save', 'memory']);
    const [load, file] = tools.slice(3, 5);
    expect(load?._meta).toEqual({ 'anthropic/alwaysLoad': true });
    for (const tool of [load, file]) expect(tool?.annotations).toMatchObject({ readOnlyHint: true });
    expect(load?.description).toContain("This agent's skills:\nnotes: The notes skill\nreport: The report skill");
  });

  test('a skill with disable-model-invocation is left out of the list but still loads by name', async () => {
    const [, , , load] = await listTools(app, box.token);
    expect(load?.description).not.toContain('deploy');
    const answer = await callSkill(app, box.token, 'skill', { name: 'deploy' });
    expect(answer.isError).toBeUndefined();
    expect(textOf(answer)).toContain('Deploy only when a person asks.');
  });

  test('an agent with no skills gets neither tool, and calling one is an unknown tool', async () => {
    await held.db.delete(skillAgents).where(eq(skillAgents.agent, BOX));
    expect((await listTools(app, box.token)).map((tool) => tool.name)).toEqual(['tool_search', 'tool_call', 'list_connectors', 'skill_save', 'memory']);
    const res = await rpc(app, box.token, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'skill', arguments: { name: 'report' } } });
    const body = (await res.json()) as { error?: { code: number; message: string } };
    expect(body.error?.code).toBe(-32602);
    expect(body.error?.message).toStartWith('Unknown tool: skill.');
  });

  test('an access key reaches its agent skills, with or without a server, and a key without the connectors scope reaches nothing', async () => {
    const remote = await addRemote(held.db, 'remote00001');
    await held.db.insert(skillAgents).values({ skill: 'skill000003', agent: 'remote00001', createdBy: 'user_01TEST', createdAt: NOW });
    expect((await listTools(app, remote.key)).map((tool) => tool.name)).toContain('skill');
    expect(textOf(await callSkill(app, remote.key, 'skill', { name: 'notes' }))).toContain('Keep notes.');
    expect((await callSkill(app, remote.key, 'skill', { name: 'report' })).isError).toBe(true);
    const gateway = await createAgentToken(held.db, { owner: OWNER, agent: 'remote00001', label: 'Gateway', createdBy: 'user_01TEST', now: NOW, scopes: ['gateway'] });
    expect((await rpc(app, gateway.token, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).status).toBe(401);
    const boxKey = await createAgentToken(held.db, { owner: OWNER, agent: BOX, label: 'Laptop', createdBy: 'user_01TEST', now: NOW });
    expect(textOf(await callSkill(app, boxKey.token, 'skill', { name: 'report' }))).toContain('Write the report for');
  });

  test("another organization's skill is never listed or loaded, even given to this agent by a stray row", async () => {
    await addSkill(held.db, { id: 'skill000009', name: 'secret', owner: STRANGER, files: [{ path: 'SKILL.md', bytes: manifest('secret') }], agents: [BOX] });
    const [, , , load] = await listTools(app, box.token);
    expect(load?.description).not.toContain('secret');
    const answer = await callSkill(app, box.token, 'skill', { name: 'secret' });
    expect(answer.isError).toBe(true);
    expect(textOf(answer)).toBe('This agent has no skill named secret. Its skills: notes, report.');
    expect((await callSkill(app, box.token, 'skill_file', { name: 'secret', path: 'SKILL.md' })).isError).toBe(true);
  });

  test('a long skill list fits about 8,000 characters: descriptions are cut, never names', async () => {
    for (let i = 10; i < 40; i += 1) {
      const name = `skill-${String(i)}`;
      await addSkill(held.db, { id: `skill0000${String(i)}`, name, description: `${'A very long description. '.repeat(40)}end`, files: [{ path: 'SKILL.md', bytes: manifest(name) }], agents: [BOX] });
    }
    const [, , , load] = await listTools(app, box.token);
    const listing = (load?.description ?? '').split("This agent's skills:\n")[1] ?? '';
    expect(listing.length).toBeLessThanOrEqual(8_000);
    const lines = listing.split('\n');
    expect(lines).toHaveLength(32);
    expect(lines.filter((line) => line.startsWith('skill-')).every((line) => line.endsWith('…'))).toBe(true);
    expect(lines).toContain('report: The report skill');
  });
});

describe('loading a skill', () => {
  test('answers SKILL.md without its front matter, the revision, the other files and the arguments', async () => {
    const answer = await callSkill(app, box.token, 'skill', { name: 'report', arguments: 'March $& 2026' });
    expect(answer.isError).toBeUndefined();
    expect(answer.content).toHaveLength(1);
    const text = textOf(answer);
    expect(text).toStartWith('Skill report, revision 1, from metro.box.\n\nWrite the report for March $& 2026.\nRun scripts/run.sh.');
    expect(text).not.toContain('description:');
    expect(text).toContain('Read one with skill_file {"name": "report", "path": "<path>", "revision": 1}');
    expect(text).toContain('- logo.png (11 bytes)\n- scripts/run.sh (12 bytes, executable)');
    const plain = textOf(await callSkill(app, box.token, 'skill', { name: 'notes', arguments: 'today' }));
    expect(plain).toBe('Skill notes, revision 1, from metro.box.\n\nKeep notes.\n\nARGUMENTS: today');
  });

  test('every load is one use, with who, how, the thread and the revision, never the arguments', async () => {
    await callSkill(app, box.token, 'skill', { name: 'report', arguments: 'private words' });
    await callSkill(app, box.token, 'skill', { name: 'notes' }, { 'box.metro/thread': 'worker', 'box.metro/by': 'person' });
    await callSkill(app, box.token, 'skill', { name: 'notes' }, { 'box.metro/thread': 'nowhere', 'box.metro/by': 'robot' });
    const key = await createAgentToken(held.db, { owner: OWNER, agent: BOX, label: 'Laptop', createdBy: 'user_01TEST', now: NOW });
    await callSkill(app, key.token, 'skill', { name: 'report' }, { 'box.metro/thread': 'chat' });
    await callSkill(app, box.token, 'skill_file', { name: 'report', path: 'scripts/run.sh' });
    const rows = await usesOf(held.db, 4);
    expect(rows.map((row) => [row.skillName, row.origin, row.token, row.thread, row.by, row.revision, row.owner, row.agent])).toEqual(
      expect.arrayContaining([
        ['report', 'box', null, null, 'model', 1, OWNER, BOX],
        ['notes', 'box', null, 'worker', 'person', 1, OWNER, BOX],
        ['notes', 'box', null, null, 'model', 1, OWNER, BOX],
        ['report', 'key', key.row.id, 'chat', 'model', 1, OWNER, BOX],
      ]),
    );
    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.at === NOW && row.agentName === `${BOX}.tail0000.ts.net` && row.skill.startsWith('skill00000'))).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('private words');
  });

  test('an unknown name lists the skills the model may load', async () => {
    const answer = await callSkill(app, box.token, 'skill', { name: 'weekly' });
    expect(answer.isError).toBe(true);
    expect(textOf(answer)).toBe('This agent has no skill named weekly. Its skills: notes, report.');
    expect((await callSkill(app, box.token, 'skill', {})).isError).toBe(true);
    expect(await held.db.$count(skillUses)).toBe(0);
  });

  test('a new revision is served at once', async () => {
    expect(textOf(await callSkill(app, box.token, 'skill', { name: 'notes' }))).toContain('Keep notes.');
    await addRevision(held.db, 'skill000003', OWNER, 2, [{ path: 'SKILL.md', bytes: manifest('notes', '', 'Keep short notes.') }]);
    const text = textOf(await callSkill(app, box.token, 'skill', { name: 'notes' }));
    expect(text).toStartWith('Skill notes, revision 2, from metro.box.\n\nKeep short notes.');
  });

  test('a load still answers when its use cannot be recorded, and the missing table is logged once', async () => {
    const warn = spyOn(log, 'warn');
    await held.client.exec('ALTER TABLE "skill_uses" RENAME TO "skill_uses_away"');
    try {
      for (const name of ['report', 'notes']) expect(textOf(await callSkill(app, box.token, 'skill', { name }))).toContain(`Skill ${name}, revision 1`);
      for (let i = 0; i < 100 && warn.mock.calls.length === 0; i += 1) await Bun.sleep(10);
      await Bun.sleep(50);
      expect(warn.mock.calls.filter((call) => String(call[0]).includes('skill_uses'))).toHaveLength(1);
    } finally {
      await held.client.exec('ALTER TABLE "skill_uses_away" RENAME TO "skill_uses"');
      warn.mockRestore();
    }
  });
});

describe('reading a skill file', () => {
  test('text comes back as text, anything else as an embedded resource with its type, and no read is a use', async () => {
    const script = await callSkill(app, box.token, 'skill_file', { name: 'report', path: 'scripts/run.sh', revision: 1 });
    expect(script.content).toEqual([{ type: 'text', text: 'echo report\n' }]);
    const image = await callSkill(app, box.token, 'skill_file', { name: 'report', path: 'logo.png' });
    expect(image.content).toEqual([{ type: 'resource', resource: { uri: 'skill://report/logo.png', mimeType: 'image/png', blob: PNG.toString('base64') } }]);
    expect(await held.db.$count(skillUses)).toBe(0);
  });

  test('an unknown skill or path is a tool error that names what exists', async () => {
    const path = await callSkill(app, box.token, 'skill_file', { name: 'report', path: 'scripts/missing.sh' });
    expect(path.isError).toBe(true);
    expect(textOf(path)).toBe('The skill report has no file scripts/missing.sh. Its files: SKILL.md, logo.png, scripts/run.sh.');
    const skill = await callSkill(app, box.token, 'skill_file', { name: 'weekly', path: 'SKILL.md' });
    expect(textOf(skill)).toBe('This agent has no skill named weekly. Its skills: notes, report.');
  });

  test('a file asked for an older revision says the skill changed instead of serving the newer one', async () => {
    await addRevision(held.db, 'skill000001', OWNER, 2, [{ path: 'SKILL.md', bytes: manifest('report') }, { path: 'scripts/run.sh', bytes: Buffer.from('echo two\n'), executable: true }]);
    const stale = await callSkill(app, box.token, 'skill_file', { name: 'report', path: 'scripts/run.sh', revision: 1 });
    expect(stale.isError).toBe(true);
    expect(textOf(stale)).toBe('The skill report changed since it was loaded: revision 1 was asked, it is now at revision 2. Call skill {"name": "report"} again, then read its files with the new revision.');
    expect((await callSkill(app, box.token, 'skill_file', { name: 'report', path: 'scripts/run.sh', revision: 2 })).content).toEqual([{ type: 'text', text: 'echo two\n' }]);
  });
});
