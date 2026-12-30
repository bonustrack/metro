import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { log } from '@metro-labs/core/log';
import { mcpServerTools } from '@metro-labs/http/mcp-server-tools';
import { connectorTools, refreshConnectorTools } from '../src/mcp-server/connector-tools.ts';
import { NOT_SET_UP, UNAVAILABLE } from '../src/mcp-server/answers.ts';
import { callSkillTool } from '../src/mcp-server/skill-client.ts';
import { declaredGroup, UNGATED } from '../src/mcp/tool-catalog.ts';
import { toolList } from '../src/mcp/tool-dispatch.ts';
import { keepEnv } from './env.ts';
import { toolSession as session } from './mcp-server-fixture.ts';
import { serveRpc, type RpcCall } from './serve.ts';
import { answerSkills, marksOf, SKILL_METHODS, skillFile, type FakeSkill } from './skills-server.ts';

const TOKEN = `mcp_${'s'.repeat(43)}`;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]);
const REPORT: FakeSkill = {
  name: 'report',
  revision: 2,
  files: { 'SKILL.md': skillFile('report', 'Writes the weekly report', 'Write the report for $ARGUMENTS.'), 'scripts/run.sh': 'echo secret words\n', 'logo.png': PNG },
  executable: ['scripts/run.sh'],
};
const DEPLOY: FakeSkill = { name: 'deploy', files: { 'SKILL.md': skillFile('deploy', 'Deploys', 'Deploy.', 'disable-model-invocation: true\n') } };
const STAGE: FakeSkill = { name: 'stage', files: { 'SKILL.md': skillFile('stage', 'Stage channels', 'Use Stage.') } };

interface Fake {
  url: string;
  calls: RpcCall[];
  headers: Record<string, unknown>[];
  skills: FakeSkill[];
  answer: ((call: RpcCall) => Record<string, unknown> | undefined) | null;
  close: () => Promise<void>;
}

let fake: Fake;
let agents = '';
const restoreEnv = keepEnv('METRO_AGENTS_DIR', 'METRO_MCP_SERVER_URL');

async function fakeServer(): Promise<Fake> {
  const made: Fake = { url: '', calls: [], headers: [], skills: [], answer: null, close: () => Promise.resolve() };
  const http = await serveRpc((call, req) => {
    if (!SKILL_METHODS.has(call.method)) return { result: { tools: mcpServerTools([{ key: 'notion', name: 'Notion' }]) } };
    made.calls.push(call);
    made.headers.push(req.headers);
    return made.answer?.(call) ?? answerSkills(made.skills, call);
  });
  made.url = http.base;
  made.close = http.close;
  return made;
}

const reads = (): RpcCall[] => fake.calls.filter((call) => call.method === 'resources/read');
const textOf = (answer: unknown): string => (answer as { content: { text?: string }[] }).content.map((block) => block.text ?? '').join('\n');
const call = (args: Record<string, unknown>, meta: Record<string, unknown> = {}, name = 'skill') => callSkillTool(name, args, meta, deps());
const deps = (): { url: string; token: string } => ({ url: fake.url, token: TOKEN });

beforeAll(async () => {
  fake = await fakeServer();
  agents = mkdtempSync(join(tmpdir(), 'metro-skill-tools-'));
  writeFileSync(join(agents, 'mcp-token'), `${TOKEN}\n`);
  process.env.METRO_AGENTS_DIR = agents;
  process.env.METRO_MCP_SERVER_URL = fake.url;
});

beforeEach(async () => {
  fake.skills = [STAGE, DEPLOY, REPORT];
  fake.answer = null;
  await refreshConnectorTools(deps());
  fake.calls.length = 0;
  fake.headers.length = 0;
});

afterAll(async () => {
  fake.skills = [];
  fake.answer = null;
  await refreshConnectorTools(deps());
  await fake.close();
  rmSync(agents, { recursive: true, force: true });
  restoreEnv();
});

describe('the skill tools the box makes from the skills of mcp.metro.box', () => {
  test('are listed only while the agent has skills, read-only and ungated, with the built-ins first and no person-only skill', async () => {
    expect(connectorTools().map((tool) => tool.name)).toEqual(['tool_search', 'tool_call', 'skill', 'skill_file']);
    const byName = new Map(toolList().tools.map((tool) => [tool.name, tool]));
    expect(byName.get('skill')?._meta).toEqual({ 'anthropic/alwaysLoad': true });
    expect(byName.get('skill')?.description).toContain("This agent's skills: stage is Metro's own, read only.\nstage: Stage channels\nreport: Writes the weekly report");
    expect(byName.get('skill')?.description).not.toContain('deploy');
    expect(byName.get('skill_file')?._meta).toBeUndefined();
    for (const name of ['skill', 'skill_file']) {
      expect(declaredGroup(name)).toBe('read');
      expect(UNGATED.has(name)).toBe(true);
      expect(Object.keys(byName.get(name)?.inputSchema.properties as object)).not.toContain('approval');
      expect(byName.get(name)?.annotations).toMatchObject({ readOnlyHint: true });
    }
    fake.skills = [];
    expect(await refreshConnectorTools(deps())).toBe(true);
    expect(toolList().tools.some((tool) => tool.name === 'skill' || tool.name === 'skill_file')).toBe(false);
  });

  test('a skill list that cannot be read keeps the last one', async () => {
    fake.answer = () => ({ error: { code: -32603, message: 'Internal error' } });
    expect(await refreshConnectorTools(deps())).toBe(false);
    expect(connectorTools().map((tool) => tool.name)).toContain('skill');
  });

  test('a call carries the thread the runner named and nothing of it is logged', async () => {
    const logs = [spyOn(log, 'info'), spyOn(log, 'warn'), spyOn(log, 'debug')];
    const runner = await session(false);
    try {
      const answer = await runner.client.callTool({ name: 'skill', arguments: { name: 'report', arguments: 'private words' }, _meta: { 'claudecode/toolUseId': 'toolu_1', 'box.metro/thread': 'worker' } });
      expect(textOf(answer)).toContain('Write the report for private words.');
      await runner.client.callTool({ name: 'skill', arguments: { name: 'report' }, _meta: { 'box.metro/thread': 'chat', 'box.metro/by': 'person' } });
      await runner.client.callTool({ name: 'skill_file', arguments: { name: 'report', path: 'scripts/run.sh' } });
      expect(reads().map((read) => [read.params.uri, marksOf(read)])).toEqual([
        ['skill://report/SKILL.md', { 'box.metro/thread': 'worker', 'box.metro/by': 'model' }],
        ['skill://report/SKILL.md', { 'box.metro/by': 'person' }],
        ['skill://report/scripts/run.sh', { 'box.metro/by': 'model' }],
      ]);
      expect(JSON.stringify(fake.calls)).not.toContain('private words');
      const logged = JSON.stringify(logs.flatMap((spy) => spy.mock.calls));
      for (const secret of [TOKEN, 'private words', 'Write the report', 'secret words']) expect(logged).not.toContain(secret);
    } finally {
      for (const spy of logs) spy.mockRestore();
      await runner.close();
    }
  });

  test('a metro.box chat is always the chat thread, and names its askers on every request', async () => {
    const chat = await session(true);
    try {
      await chat.client.callTool({ name: 'skill', arguments: { name: 'report' }, _meta: { 'box.metro/thread': 'main', 'box.metro/by': 'person' } });
      expect(fake.calls).toHaveLength(2);
      for (const sent of fake.calls) expect(marksOf(sent)).toEqual({ 'box.metro/thread': 'chat', 'box.metro/by': 'person', 'box.metro/chat': { users: [] } });
    } finally {
      await chat.close();
    }
  });

  test('an agent with no skills has no skill tool: a call is refused on the box and never reaches mcp.metro.box', async () => {
    fake.skills = [];
    await refreshConnectorTools(deps());
    fake.calls.length = 0;
    const runner = await session(false);
    try {
      expect(await runner.client.callTool({ name: 'skill', arguments: { name: 'report' } })).toMatchObject({ isError: true, content: [{ type: 'text', text: 'unknown tool: skill' }] });
      expect(fake.calls).toEqual([]);
    } finally {
      await runner.close();
    }
  });
});

describe('loading a skill as a client of the standard', () => {
  test('asks for the entry and the file at once, in MCP 2026-07-28 with its headers', async () => {
    await call({ name: 'report' });
    expect(fake.calls.map((sent) => sent.method).sort()).toEqual(['resources/read', 'skills/get']);
    for (const [i, sent] of fake.calls.entries()) expect(fake.headers[i]).toMatchObject({ 'mcp-protocol-version': '2026-07-28', 'mcp-method': sent.method, 'x-metro-skills': 'builtin' });
    expect(fake.headers[fake.calls.findIndex((sent) => sent.method === 'resources/read')]?.['mcp-name']).toBe('skill://report/SKILL.md');
  });

  test('answers the instructions, the revision and the other files; a person-only skill and a built-in load too', async () => {
    const text = textOf(await call({ name: 'report', arguments: 'May' }));
    expect(text).toStartWith('Skill report, revision 2, from metro.box.\n\nWrite the report for May.');
    expect(text).toContain('- scripts/run.sh (18 bytes, executable)\n- logo.png (6 bytes)');
    expect(textOf(await call({ name: 'deploy' }))).toContain('Deploy.');
    expect(textOf(await call({ name: 'stage' }))).toBe("Skill stage, one of Metro's own skills, from metro.box.\n\nUse Stage.");
  });

  test('a file comes back as text or as an embedded resource', async () => {
    expect(await call({ name: 'report', path: 'scripts/run.sh', revision: 2 }, {}, 'skill_file')).toEqual({ content: [{ type: 'text', text: 'echo secret words\n' }] });
    expect(await call({ name: 'report', path: 'logo.png' }, {}, 'skill_file')).toMatchObject({ content: [{ type: 'resource', resource: { uri: 'skill://report/logo.png', blob: PNG.toString('base64') } }] });
  });

  test('bytes that do not match the digest are asked once more, then never used', async () => {
    let changing = 1;
    fake.answer = (sent) => (sent.method === 'resources/read' && changing-- > 0 ? { result: { contents: [{ uri: sent.params.uri, text: 'other bytes' }] } } : undefined);
    expect(textOf(await call({ name: 'report' }))).toContain('Write the report');
    changing = 9;
    fake.calls.length = 0;
    expect(await call({ name: 'report' })).toEqual({ content: [{ type: 'text', text: UNAVAILABLE }], isError: true });
    expect(reads()).toHaveLength(2);
  });

  test('says what is wrong: an unknown skill or file, an older revision, a bad call, no token, no answer', async () => {
    expect(textOf(await call({ name: 'nope' }))).toBe('This agent has no skill named nope. Its skills: stage, report.');
    expect(textOf(await call({ name: 'nope' }, { 'box.metro/chat': { users: [] } }))).toBe('No skill named nope is available to this agent in this chat. The skills it may use here: stage, report.');
    expect(textOf(await call({ name: 'report', path: 'none.md' }, {}, 'skill_file'))).toBe('The skill report has no file none.md. Its files: SKILL.md, scripts/run.sh, logo.png.');
    expect(textOf(await call({ name: 'stage', path: 'none.md' }, {}, 'skill_file'))).toContain("one of Metro's own skills and has no files");
    expect(textOf(await call({ name: 'report', path: 'logo.png', revision: 1 }, {}, 'skill_file'))).toContain('revision 1 was asked, it is now at revision 2');
    expect(await call({})).toMatchObject({ isError: true });
    expect(textOf(await callSkillTool('skill', { name: 'report' }, {}, { url: fake.url, token: null }))).toBe(NOT_SET_UP);
    fake.answer = () => ({ error: { code: -32603, message: 'Internal error' } });
    expect(textOf(await call({ name: 'report' }))).toBe(UNAVAILABLE);
  });
});
