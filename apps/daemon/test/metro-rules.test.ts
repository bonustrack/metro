import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { log } from '@metro-labs/core/log';
import { METRO_VERSION } from '@metro-labs/core/version';
import { setKeyMap } from '../src/agents/keys.ts';
import { servedRules } from '../src/mcp-server/rules.ts';
import { handleMemoryEndpoint } from '../src/mcp/memory-endpoint.ts';
import { handleRulesEndpoint, metroRules, type RulesDeps } from '../src/mcp/rules-endpoint.ts';

const TOKEN = `mcp_${'r'.repeat(43)}`;
const KEY = `mk_${'q'.repeat(43)}`;
const RULES = 'You are the main thread. Delegate.';

interface Seen {
  method: string;
  params: Record<string, unknown>;
  headers: IncomingMessage['headers'];
}

const seen: Seen[] = [];
let answer: (method: string, params: Record<string, unknown>) => Record<string, unknown> = () => ({ result: { rules: RULES } });
let mcp: Server;
let mcpUrl = '';
let daemon: Server;
let base = '';
let dir = '';
let packageFile = '';

const port = (): number => 10_000 + Math.floor(Math.random() * 20_000);

async function listen(server: Server): Promise<string> {
  for (;;) {
    const at = port();
    const bound = await new Promise<boolean>((resolve) => {
      server.once('error', () => { resolve(false); });
      server.listen(at, '127.0.0.1', () => { resolve(true); });
    });
    if (bound) return `http://127.0.0.1:${String(at)}`;
  }
}

function fakeMcp(req: IncomingMessage, res: ServerResponse): void {
  let raw = '';
  req.on('data', (chunk: Buffer) => { raw += chunk.toString('utf8'); });
  req.on('end', () => {
    const body = JSON.parse(raw) as { id: number; method: string; params: Record<string, unknown> };
    seen.push({ method: body.method, params: body.params, headers: req.headers });
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...answer(body.method, body.params) }));
  });
}

const fakeDeps = { url: '', token: TOKEN, reregister: () => undefined };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'metro-rules-'));
  packageFile = join(dir, 'METRO.md');
  writeFileSync(packageFile, '---\nname: metro\ndescription: rules\n---\nThe copy in the package.\n');
  mcp = createServer(fakeMcp);
  mcpUrl = await listen(mcp);
  fakeDeps.url = mcpUrl;
  setKeyMap([{ key: KEY, agentId: 'agent000001' }]);
  const rules: RulesDeps = { packageFile, served: () => servedRules(fakeDeps) };
  daemon = createServer((req, res) => {
    if (!handleMemoryEndpoint(req, res) && !handleRulesEndpoint(req, res, rules)) res.writeHead(404).end();
  });
  base = await listen(daemon);
});

beforeEach(() => {
  seen.length = 0;
  answer = () => ({ result: { rules: RULES } });
});

afterAll(async () => {
  await new Promise<void>((resolve) => { mcp.close(() => { resolve(); }); });
  await new Promise<void>((resolve) => { daemon.close(() => { resolve(); }); });
  rmSync(dir, { recursive: true, force: true });
});

describe('the metro rules from mcp.metro.box', () => {
  test('are asked with metro/rules, and every request says the version and that the box takes built-in skills', async () => {
    expect(await servedRules(fakeDeps)).toEqual({ ok: true, rules: RULES });
    expect(seen.map((one) => one.method)).toEqual(['metro/rules']);
    expect(seen[0]?.headers['x-metro-version']).toBe(METRO_VERSION);
    expect(seen[0]?.headers['x-metro-skills']).toBe('builtin');
  });

  test('an empty, refused or missing answer says why, and nothing set up says so too', async () => {
    answer = () => ({ result: { rules: '  ' } });
    expect(await servedRules(fakeDeps)).toEqual({ ok: false, reason: 'mcp.metro.box answered no rules' });
    answer = () => ({ error: { code: -32601, message: 'Method not found: metro/rules' } });
    expect(await servedRules(fakeDeps)).toEqual({ ok: false, reason: 'mcp.metro.box refused: Method not found: metro/rules' });
    const unset = await servedRules({ ...fakeDeps, token: null });
    expect(unset.ok).toBe(false);
    expect(unset.ok ? '' : unset.reason).toContain('not linked to its organization yet');
  });

  test('fall back to the copy in the installed package with a log line, and to nothing only when that copy is missing too', async () => {
    const info = spyOn(log, 'info');
    try {
      expect(await metroRules({ packageFile, served: () => Promise.resolve({ ok: true, rules: RULES }) })).toEqual({ rules: RULES, from: 'metro' });
      expect(await metroRules({ packageFile, served: () => Promise.resolve({ ok: false, reason: 'off' }) })).toEqual({ rules: 'The copy in the package.', from: 'package' });
      expect(info.mock.calls.some((call) => String(call[1]).includes('copy of the metro rules in the installed package'))).toBe(true);
    } finally {
      info.mockRestore();
    }
    expect(await metroRules({ packageFile: join(dir, 'none.md'), served: () => Promise.resolve({ ok: false, reason: 'off' }) })).toBeNull();
  });
});

describe('GET /mcp/rules on the daemon', () => {
  test('answers the agent key only, with the rules and where they came from', async () => {
    expect((await fetch(`${base}/mcp/rules`)).status).toBe(401);
    expect((await fetch(`${base}/mcp/rules`, { headers: { authorization: `Bearer ${KEY}`, 'x-forwarded-for': '1.2.3.4', 'x-forwarded-host': 'box.ts.net' } })).status).toBe(401);
    expect((await fetch(`${base}/mcp/rules`, { method: 'POST', headers: { authorization: `Bearer ${KEY}` } })).status).toBe(405);
    const res = await fetch(`${base}/mcp/rules`, { headers: { authorization: `Bearer ${KEY}` } });
    expect(await res.json()).toEqual({ rules: RULES, from: 'metro' });
  });
});

describe('the memory routine endpoint', () => {
  test('loads a skill through mcp.metro.box as the model, with no thread, and answers its text', async () => {
    const saved = { dir: process.env.METRO_AGENTS_DIR, url: process.env.METRO_MCP_SERVER_URL };
    process.env.METRO_AGENTS_DIR = dir;
    process.env.METRO_MCP_SERVER_URL = mcpUrl;
    writeFileSync(join(dir, 'mcp-token'), `${TOKEN}\n`);
    answer = () => ({ result: { content: [{ type: 'text', text: 'Skill memory, one of Metro\'s own skills.' }] } });
    try {
      const res = await fetch(`${base}/mcp/memory`, {
        method: 'POST',
        headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'skill', arguments: { name: 'memory' } } }),
      });
      const body = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } };
      expect(body.result.content[0]?.text).toBe("Skill memory, one of Metro's own skills.");
      expect(seen.at(-1)?.params).toEqual({ name: 'skill', arguments: { name: 'memory' }, _meta: { 'box.metro/by': 'model' } });
      answer = () => ({ result: { content: [{ type: 'text', text: 'This agent has no skill named memory.' }], isError: true } });
      const refused = await fetch(`${base}/mcp/memory`, {
        method: 'POST',
        headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'skill', arguments: { name: 'memory' } } }),
      });
      expect(((await refused.json()) as { result: { isError?: boolean } }).result.isError).toBe(true);
    } finally {
      if (saved.dir === undefined) delete process.env.METRO_AGENTS_DIR;
      else process.env.METRO_AGENTS_DIR = saved.dir;
      if (saved.url === undefined) delete process.env.METRO_MCP_SERVER_URL;
      else process.env.METRO_MCP_SERVER_URL = saved.url;
    }
  });
});
