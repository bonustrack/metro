import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { log } from '@metro-labs/core/log';
import type { CallLine } from '../src/chat-askers.ts';
import { personLoader, skillLoader } from '../src/chat-skill-load.ts';

interface Seen {
  name: string;
  arguments: unknown;
  meta: unknown;
  authorization: string | null;
  chat: string | null;
}

const KEY = 'mk_chat_skill_test';
const seen: Seen[] = [];
const ended: string[] = [];
let answer: (name: string) => CallToolResult = () => ({ content: [] });
let http: ReturnType<typeof Bun.serve> | null = null;
let url = '';

function daemon(headers: Headers): Server {
  const server = new Server({ name: 'metro', version: '0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(CallToolRequestSchema, (request) => {
    const args = request.params.arguments ?? {};
    seen.push({ name: request.params.name, arguments: args, meta: request.params._meta ?? null, authorization: headers.get('authorization'), chat: headers.get('x-metro-chat') });
    return Promise.resolve(answer(typeof args.name === 'string' ? args.name : ''));
  });
  return server;
}

beforeAll(() => {
  const sessions = new Map<string, WebStandardStreamableHTTPServerTransport>();
  for (let tries = 0; http === null && tries < 20; tries += 1) {
    try {
      http = Bun.serve({
        port: 10_000 + Math.floor(Math.random() * 19_000),
        async fetch(req) {
          const id = req.headers.get('mcp-session-id');
          if (req.method === 'DELETE' && id !== null) ended.push(id);
          let transport = id === null ? undefined : sessions.get(id);
          if (transport === undefined) {
            const made = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: () => crypto.randomUUID(), onsessioninitialized: (sid) => { sessions.set(sid, made); } });
            await daemon(req.headers).connect(made);
            transport = made;
          }
          return transport.handleRequest(req);
        },
      });
    } catch {
      http = null;
    }
  }
  url = `http://127.0.0.1:${String(http?.port ?? 0)}/mcp`;
});

afterAll(async () => {
  await http?.stop(true);
});

beforeEach(() => {
  seen.length = 0;
  ended.length = 0;
});

describe('Metro loads a skill a person asked for with /name', () => {
  test('as a chat client with the agent key, marked as asked by a person, and answers the skill text', async () => {
    answer = (name) => ({ content: [{ type: 'text', text: `Skill ${name}, revision 3, from metro.box.` }, { type: 'text', text: 'Files of this skill.' }] });
    const load = skillLoader(url, KEY);
    expect(await load('report', 'Q3 sales')).toBe('Skill report, revision 3, from metro.box.\n\nFiles of this skill.');
    expect(await load('report', '')).toBe('Skill report, revision 3, from metro.box.\n\nFiles of this skill.');
    expect(seen).toEqual([
      { name: 'skill', arguments: { name: 'report', arguments: 'Q3 sales' }, meta: { 'box.metro/by': 'person' }, authorization: `Bearer ${KEY}`, chat: '1' },
      { name: 'skill', arguments: { name: 'report' }, meta: { 'box.metro/by': 'person' }, authorization: `Bearer ${KEY}`, chat: '1' },
    ]);
    expect(ended).toHaveLength(2);
  });

  test('names the message it loads for, so the box can tell the daemon whose it is; a reply with no message names none', async () => {
    answer = (name) => ({ content: [{ type: 'text', text: `Skill ${name}.` }] });
    const lines: CallLine[] = [];
    expect(await personLoader(skillLoader(url, KEY), 'msg00000001', (line) => lines.push(line))('report', '')).toBe('Skill report.');
    expect(await personLoader(skillLoader(url, KEY), null, (line) => lines.push(line))('report', '')).toBe('Skill report.');
    expect(lines).toEqual([{ t: 'call', id: expect.stringMatching(/^metro_skill_[A-Za-z0-9_-]{11}$/), of: ['msg00000001'] }]);
    expect(seen.map((call) => call.meta)).toEqual([{ 'box.metro/by': 'person', 'claudecode/toolUseId': lines[0]?.id }, { 'box.metro/by': 'person' }]);
  });

  test('an error answer, an empty one or an unreachable daemon is no skill, and nothing of the message is logged', async () => {
    const warn = spyOn(log, 'warn');
    try {
      answer = () => ({ content: [{ type: 'text', text: 'This agent has no skill named nosuch.' }], isError: true });
      expect(await skillLoader(url, KEY)('nosuch', 'private words')).toBeNull();
      answer = () => ({ content: [{ type: 'image', data: 'aGk=', mimeType: 'image/png' }] });
      expect(await skillLoader(url, KEY)('report', 'private words')).toBeNull();
      expect(await skillLoader('http://127.0.0.1:9/mcp', KEY, 2_000)('report', 'private words')).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(warn.mock.calls)).not.toContain('private words');
    } finally {
      warn.mockRestore();
    }
  });
});
