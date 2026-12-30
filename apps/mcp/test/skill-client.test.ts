import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { callSkillTool, readSkillTools } from '../../daemon/src/mcp-server/skill-client.ts';
import { enrollAgent, OWNER, PGLITE_START_MS, rpc, startApp, testDb, type TestAgent, type TestApp, type TestDb } from './helpers.ts';
import { grant, PLAIN, seedPeople, toEveryone } from './member-fixture.ts';
import { addOrganizations, addRevision, addSkill, manifest, usesOf } from './skills-fixture.ts';

const BOX = 'agent000001';
const BUILTINS = { 'x-metro-skills': 'builtin' };
const CHAT = { 'box.metro/chat': { users: [PLAIN] } };

let held: TestDb;
let app: TestApp;
let box: TestAgent;

const deps = (): { url: string; token: string } => ({ url: app.base, token: box.token });

async function served(method: string, params: Record<string, unknown> = {}): Promise<{ tools: { name: string }[] } & Record<string, unknown>> {
  return ((await (await rpc(app, box.token, { jsonrpc: '2.0', id: 1, method, params }, BUILTINS)).json()) as { result: { tools: { name: string }[] } & Record<string, unknown> }).result;
}

beforeAll(async () => { held = await testDb(); }, PGLITE_START_MS);
beforeEach(async () => {
  await held.reset();
  await addOrganizations(held.db);
  await seedPeople(held.db);
  box = await enrollAgent(held.db, BOX);
  const files = [
    { path: 'SKILL.md', bytes: manifest('report', '', 'Write the report for $ARGUMENTS.') },
    { path: 'my notes/run.sh', bytes: Buffer.from('echo hi\n'), executable: true },
    { path: 'logo.png', bytes: Buffer.from([0x89, 0x50, 0x00, 0xff]) },
  ];
  await addSkill(held.db, { id: 'skill000001', name: 'report', revision: 3, files, agents: [BOX] });
  await addSkill(held.db, { id: 'skill000002', name: 'deploy', files: [{ path: 'SKILL.md', bytes: manifest('deploy', 'disable-model-invocation: true\n') }], agents: [BOX] });
  await addSkill(held.db, { id: 'skill000003', name: 'odd--name', files: [{ path: 'SKILL.md', bytes: manifest('odd--name') }], agents: [BOX] });
  app = await startApp(held.db, () => Promise.reject(new Error('no vendor in this test')));
});
afterEach(async () => { await app.close(); });
afterAll(async () => { await held.close(); });

describe("the box's skill client against the real mcp.metro.box", () => {
  test('makes the very tools mcp.metro.box serves', async () => {
    const tools = (await served('tools/list')).tools.filter((tool) => tool.name === 'skill' || tool.name === 'skill_file');
    expect(await readSkillTools(deps())).toEqual(tools as never);
  });

  test('gives the very answer of the served tool, in the agent session and in a chat', async () => {
    await grant(held.db, { skill: 'skill000001' }, toEveryone);
    const calls: [string, Record<string, unknown>][] = [
      ['skill', { name: 'report', arguments: 'May' }], ['skill', { name: 'deploy' }], ['skill', { name: 'odd--name' }], ['skill', { name: 'stage' }], ['skill', { name: 'memory' }], ['skill', { name: 'nope' }], ['skill', {}],
      ['skill_file', { name: 'report', path: 'my notes/run.sh', revision: 3 }], ['skill_file', { name: 'report', path: 'logo.png' }], ['skill_file', { name: 'report', path: 'none.md' }],
      ['skill_file', { name: 'report', path: 'logo.png', revision: 1 }], ['skill_file', { name: 'stage', path: 'none.md' }], ['skill_file', { name: 'nope', path: 'a.md' }],
    ];
    for (const meta of [{}, CHAT])
      for (const [name, args] of calls) expect([name, args, meta, await callSkillTool(name, args, meta, deps())]).toEqual([name, args, meta, await served('tools/call', { name, arguments: args, _meta: meta })]);
  }, 20_000);

  test('a load is one use with its thread and who asked, and a new revision is loaded at once', async () => {
    await callSkillTool('skill', { name: 'report' }, { 'box.metro/thread': 'chat', 'box.metro/by': 'person' }, deps());
    await callSkillTool('skill_file', { name: 'report', path: 'logo.png' }, {}, deps());
    await usesOf(held.db, 1);
    await Bun.sleep(30);
    expect((await usesOf(held.db, 1)).map((use) => [use.skillName, use.revision, use.origin, use.thread, use.by])).toEqual([['report', 3, 'box', 'chat', 'person']]);
    await addRevision(held.db, 'skill000001', OWNER, 4, [{ path: 'SKILL.md', bytes: manifest('report', '', 'Second version.') }]);
    expect(JSON.stringify(await callSkillTool('skill', { name: 'report' }, {}, deps()))).toContain('revision 4, from metro.box.\\n\\nSecond version.');
  });
});
