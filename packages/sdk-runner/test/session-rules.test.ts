import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rulesUrl, sessionRules } from '../src/session-rules.ts';

let dir = '';
let rulesFile = '';
const asked: { url: string; authorization: string }[] = [];

const answering = (status: number, body: unknown) => (url: string, init: RequestInit): Promise<Response> => {
  asked.push({ url, authorization: new Headers(init.headers).get('authorization') ?? '' });
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
};

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'metro-session-rules-'));
  rulesFile = join(dir, 'METRO.md');
  writeFileSync(rulesFile, '---\nname: metro\ndescription: x\n---\nThe copy in the package.\n');
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the rules a runner session starts with', () => {
  const cfg = { mcpUrl: 'http://127.0.0.1:8420/mcp', key: 'mk_x', get rulesFile(): string { return rulesFile; } };

  test('come from the daemon, asked with the agent key next to its MCP address', async () => {
    expect(rulesUrl('http://127.0.0.1:8420/mcp/')).toBe('http://127.0.0.1:8420/mcp/rules');
    expect(await sessionRules(cfg, answering(200, { rules: ' Delegate. ', from: 'metro' }))).toBe('Delegate.');
    expect(asked.at(-1)).toEqual({ url: 'http://127.0.0.1:8420/mcp/rules', authorization: 'Bearer mk_x' });
  });

  test('fall back to the copy in the installed package when the daemon has none, and to nothing without that copy', async () => {
    expect(await sessionRules(cfg, answering(503, { error: 'no rules' }))).toBe('The copy in the package.');
    expect(await sessionRules(cfg, answering(200, { rules: '' }))).toBe('The copy in the package.');
    expect(await sessionRules(cfg, () => Promise.reject(new Error('down')))).toBe('The copy in the package.');
    expect(await sessionRules({ ...cfg, rulesFile: null }, answering(404, {}))).toBeNull();
    expect(await sessionRules({ ...cfg, rulesFile: join(dir, 'none.md') }, answering(404, {}))).toBeNull();
  });
});
