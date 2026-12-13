import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { skillUses } from '@metro-labs/connectors/db/schema';
import { readBuiltins } from '../src/builtin-skills.ts';
import { enrollAgent, PGLITE_START_MS, rpc, startApp, testDb, type TestAgent, type TestApp, type TestDb } from './helpers.ts';
import { addOrganizations, addRemote, addSkill, manifest, textOf, usesOf, type ListedTool, type SkillAnswer } from './skills-fixture.ts';

const BOX = 'agent000001';
const NOW = Date.parse('2026-12-05T10:00:00.000Z');
const NEW_BOX = { 'x-metro-skills': 'builtin', 'x-metro-version': '0.1.0-beta.356' };
const SKILLS = join(import.meta.dir, '..', '..', '..', 'packages', 'cli', 'skills');
const bodyOf = (file: string): string => readFileSync(join(SKILLS, file), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '').trim();

let held: TestDb;
let app: TestApp;
let box: TestAgent;

const noFetch = (): Promise<Response> => Promise.reject(new Error('no vendor in this test'));

async function listed(token: string, headers: Record<string, string> = {}): Promise<ListedTool[]> {
  const body = (await (await rpc(app, token, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, headers)).json()) as { result: { tools: ListedTool[] } };
  return body.result.tools;
}

async function called(token: string, name: string, args: unknown, headers: Record<string, string> = {}, meta?: Record<string, unknown>): Promise<SkillAnswer & { error?: { code: number; message: string } }> {
  const params = { name, arguments: args, ...(meta === undefined ? {} : { _meta: meta }) };
  const body = (await (await rpc(app, token, { jsonrpc: '2.0', id: 9, method: 'tools/call', params }, headers)).json()) as { result?: SkillAnswer; error?: { code: number; message: string } };
  return body.result ?? { content: [], error: body.error };
}

beforeAll(async () => {
  held = await testDb();
}, PGLITE_START_MS);

beforeEach(async () => {
  await held.reset();
  await addOrganizations(held.db);
  box = await enrollAgent(held.db, BOX);
  app = await startApp(held.db, noFetch, { now: () => NOW });
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await held.close();
});

describe("Metro's own skills", () => {
  test('are read from the one copy in the repo, without their front matter, and a missing copy refuses to start', () => {
    const builtins = readBuiltins();
    expect(builtins.skills.map((skill) => [skill.id, skill.name, skill.revision])).toEqual([['metro:stage', 'stage', 1], ['metro:memory', 'memory', 1]]);
    expect(builtins.skills[0]?.body).toBe(bodyOf('STAGE.md'));
    expect(builtins.skills[0]?.description).toStartWith('How to use Stage channels');
    expect(builtins.rules).toBe(bodyOf('METRO.md'));
    const empty = mkdtempSync(join(tmpdir(), 'metro-builtins-'));
    try {
      expect(() => readBuiltins(empty)).toThrow();
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  test('a box that does not say it takes them (beta.355 and older) sees only its organization skills, as before', async () => {
    expect((await listed(box.token)).map((tool) => tool.name)).toEqual(['tool_search', 'tool_call', 'list_connectors', 'skill_save', 'memory']);
    const refused = await called(box.token, 'skill', { name: 'stage' });
    expect(refused.error?.message).toStartWith('Unknown tool: skill.');
    await addSkill(held.db, { id: 'skill000001', name: 'report', files: [{ path: 'SKILL.md', bytes: manifest('report') }], agents: [BOX] });
    const [, , , load] = await listed(box.token);
    expect(load?.description).toContain("This agent's skills:\nreport: The report skill");
    expect(load?.description).not.toContain('stage');
    expect(textOf(await called(box.token, 'skill', { name: 'memory' }))).toBe('This agent has no skill named memory. Its skills: report.');
  });

  test('a box that says it takes them always gets the skill tool, with stage and memory first in its list', async () => {
    const tools = await listed(box.token, NEW_BOX);
    expect(tools.map((tool) => tool.name)).toEqual(['tool_search', 'tool_call', 'list_connectors', 'skill', 'skill_file', 'skill_save', 'memory']);
    expect(tools[3]?.description).toContain("This agent's skills: stage and memory are Metro's own, read only.\nstage: How to use Stage channels");
    expect(tools[3]?.description).toContain('\nmemory: How this agent keeps its long-term memory');
    await addSkill(held.db, { id: 'skill000001', name: 'report', files: [{ path: 'SKILL.md', bytes: manifest('report') }], agents: [BOX] });
    const listing = ((await listed(box.token, NEW_BOX))[3]?.description ?? '').split('\n').slice(-3).map((line) => line.split(':')[0]);
    expect(listing).toEqual(['stage', 'memory', 'report']);
  });

  test('loads one as text, with the arguments, counted as a use under its reserved id, and has no files', async () => {
    const answer = await called(box.token, 'skill', { name: 'stage', arguments: 'make a channel' }, NEW_BOX, { 'box.metro/thread': 'worker', 'box.metro/by': 'person' });
    expect(answer.isError).toBeUndefined();
    expect(textOf(answer)).toBe(`Skill stage, one of Metro's own skills, from metro.box.\n\n${bodyOf('STAGE.md')}\n\nARGUMENTS: make a channel`);
    const file = await called(box.token, 'skill_file', { name: 'memory', path: 'scripts/x.sh' }, NEW_BOX);
    expect(file.isError).toBe(true);
    expect(textOf(file)).toBe("The skill memory has no file scripts/x.sh. It is one of Metro's own skills and has no files besides its instructions.");
    const [row] = await usesOf(held.db, 1);
    expect([row?.skill, row?.skillName, row?.revision, row?.origin, row?.token, row?.thread, row?.by]).toEqual(['metro:stage', 'stage', 1, 'box', null, 'worker', 'person']);
    expect(await held.db.$count(skillUses)).toBe(1);
  });

  test('every access key gets stage, with or without a server, and its uses say so; memory needs the memory permission', async () => {
    const remote = await addRemote(held.db, 'remote00001');
    expect((await listed(remote.key)).map((tool) => tool.name)).toContain('skill');
    expect(textOf(await called(remote.key, 'skill', { name: 'stage' }))).toBe(`Skill stage, one of Metro's own skills, from metro.box.\n\n${bodyOf('STAGE.md')}`);
    const [row] = await usesOf(held.db, 1);
    expect([row?.skill, row?.origin, row?.token, row?.agent]).toEqual(['metro:stage', 'key', remote.tokenId, 'remote00001']);
    expect(textOf(await called(remote.key, 'skill', { name: 'memory' }))).toBe('This agent has no skill named memory. Its skills: stage.');
  });
});

describe('the metro rules', () => {
  test("a box's own token reads them, and an access key cannot", async () => {
    const res = await rpc(app, box.token, { jsonrpc: '2.0', id: 4, method: 'metro/rules' }, NEW_BOX);
    expect(((await res.json()) as { result: { rules: string } }).result.rules).toBe(bodyOf('METRO.md'));
    const remote = await addRemote(held.db, 'remote00001');
    const refused = (await (await rpc(app, remote.key, { jsonrpc: '2.0', id: 4, method: 'metro/rules' })).json()) as { error: { code: number; message: string } };
    expect(refused.error.code).toBe(-32601);
    expect(refused.error.message).toContain("for an agent's own server");
  });

  test('a rules read is never a skill use', async () => {
    await rpc(app, box.token, { jsonrpc: '2.0', id: 4, method: 'metro/rules' }, NEW_BOX);
    await Bun.sleep(50);
    expect(await held.db.$count(skillUses)).toBe(0);
  });
});
