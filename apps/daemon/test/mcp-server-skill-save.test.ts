import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mcpServerTools } from '@metro-labs/http/mcp-server-tools';
import { skillSaveTool } from '@metro-labs/http/skill-save-tool';
import { connectorTools, onConnectorToolsChanged, refreshConnectorTools } from '../src/mcp-server/connector-tools.ts';
import { declaredGroup, ungated } from '../src/mcp/tool-catalog.ts';
import { toolSchemaSignature } from '../src/mcp/tool-dispatch.ts';
import { keepEnv } from './env.ts';
import { toolSession as session } from './mcp-server-fixture.ts';
import { serveRpc, type RpcCall } from './serve.ts';
import { answerSkills, SKILL_METHODS, skillFile, type FakeSkill } from './skills-server.ts';

const TOKEN = `mcp_${'k'.repeat(43)}`;
const SAVED = { content: [{ type: 'text', text: 'Saved the new skill weekly, revision 1.' }], structuredContent: { name: 'weekly', revision: 1 } };
const REFUSED = { content: [{ type: 'text', text: 'The skill report was made by a person on metro.box.' }], isError: true };

interface Fake {
  url: string;
  lists: number;
  calls: Record<string, unknown>[];
  skills: FakeSkill[];
  answer: Record<string, unknown>;
  close: () => Promise<void>;
}

let fake: Fake;
let agents = '';
const restoreEnv = keepEnv('METRO_AGENTS_DIR', 'METRO_MCP_SERVER_URL');

const served = (): unknown[] => [...mcpServerTools([]), skillSaveTool()];
const skill = (name: string, description: string): FakeSkill => ({ name, files: { 'SKILL.md': skillFile(name, description) } });

function answerOf(made: Fake, body: RpcCall): unknown {
  if (body.method === 'tools/list') {
    made.lists += 1;
    return { tools: served() };
  }
  made.calls.push(body.params);
  if (made.answer === SAVED) made.skills = [...made.skills, skill('weekly', 'Writes the weekly report')];
  return made.answer;
}

async function fakeServer(): Promise<Fake> {
  const made: Fake = { url: '', lists: 0, calls: [], skills: [], answer: SAVED, close: () => Promise.resolve() };
  const http = await serveRpc((body) => (SKILL_METHODS.has(body.method) ? answerSkills(made.skills, body) : { result: answerOf(made, body) }));
  made.url = http.base;
  made.close = http.close;
  return made;
}

const skillDescription = (): string => connectorTools().find((tool) => tool.name === 'skill')?.description ?? '';

const SAVE_CALL = { name: 'skill_save', arguments: { name: 'weekly', files: [{ path: 'SKILL.md', text: '---\nname: weekly\n---\n' }] } };

beforeAll(async () => {
  fake = await fakeServer();
  agents = mkdtempSync(join(tmpdir(), 'metro-skill-save-'));
  writeFileSync(join(agents, 'mcp-token'), `${TOKEN}\n`);
  process.env.METRO_AGENTS_DIR = agents;
  process.env.METRO_MCP_SERVER_URL = fake.url;
});

beforeEach(async () => {
  fake.skills = [skill('report', 'Writes the report')];
  fake.calls.length = 0;
  fake.answer = SAVED;
  await refreshConnectorTools({ url: fake.url, token: TOKEN });
  fake.lists = 0;
});

afterAll(async () => {
  fake.skills = [];
  await refreshConnectorTools({ url: fake.url, token: TOKEN });
  await fake.close();
  rmSync(agents, { recursive: true, force: true });
  restoreEnv();
});

describe('skill_save on the box', () => {
  test('is forwarded as served: a write that is not destructive, ungated, with no approval field', () => {
    expect(connectorTools().map((tool) => tool.name)).toEqual(['tool_search', 'tool_call', 'skill', 'skill_file', 'skill_save']);
    expect(declaredGroup('skill_save')).toBe('write');
    expect(ungated('skill_save')).toBe(true);
    expect(connectorTools().find((tool) => tool.name === 'skill_save')?.inputSchema).toEqual(skillSaveTool().inputSchema);
  });

  test('a save that worked reads the tool list again before it answers, so every session gets the new skill in the skill tool', async () => {
    const before = toolSchemaSignature();
    let told = 0;
    const stop = onConnectorToolsChanged(() => { told += 1; });
    const runner = await session();
    try {
      expect(skillDescription()).not.toContain('weekly');
      const answer = await runner.client.callTool(SAVE_CALL);
      expect(answer.structuredContent).toEqual(SAVED.structuredContent);
      expect(fake.calls).toEqual([SAVE_CALL]);
      expect(fake.lists).toBe(1);
      expect(skillDescription()).toContain('weekly: Writes the weekly report');
      expect(told).toBe(1);
      expect(toolSchemaSignature()).not.toBe(before);
    } finally {
      stop();
      await runner.close();
    }
  });

  test('a refused save reads nothing again and answers the refusal as it came', async () => {
    fake.answer = REFUSED;
    const runner = await session();
    try {
      expect(await runner.client.callTool(SAVE_CALL)).toMatchObject(REFUSED);
      expect(fake.lists).toBe(0);
      expect(skillDescription()).not.toContain('weekly');
    } finally {
      await runner.close();
    }
  });
});
