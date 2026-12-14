import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { randomInt } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleClaudeRequest } from '../src/claude/api.js';
import { auth } from './identity-helper.ts';

const OWNER = '0xef8305e140ac520225daf050e2f71d5fbcc543e7';
const PROJECT = '-home-me-proj';
const SESSION = '11111111-2222-4333-8444-555555555555';
const line = (o: unknown): string => `${JSON.stringify(o)}\n`;
const RAW =
  line({ type: 'queue-operation', operation: 'enqueue', timestamp: '2026-09-04T09:00:00.000Z', sessionId: SESSION }) +
  line({ cwd: '/home/me/proj', sessionId: SESSION, type: 'user', uuid: 'u1', message: { role: 'user', content: 'Make the sidebar blue' } }) +
  'this line is not json\n' +
  line({ type: 'ai-title', sessionId: SESSION, aiTitle: 'Blue sidebar' });

let dir = '';
let server: Server;
let base = '';

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'metro-claude-'));
  mkdirSync(join(dir, 'projects', PROJECT, SESSION), { recursive: true });
  mkdirSync(join(dir, 'projects', 'other'), { recursive: true });
  writeFileSync(join(dir, 'projects', PROJECT, `${SESSION}.jsonl`), RAW);
  server = createServer((req, res) => {
    if (handleClaudeRequest(req, res, { dir: () => dir })) return;
    res.writeHead(404).end();
  });
  await new Promise<void>((done) => {
    server.listen(randomInt(10_000, 30_000), '127.0.0.1', done);
  });
  base = `http://127.0.0.1:${String((server.address() as { port: number }).port)}`;
});

afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const call = async (method: string, path: string, body?: string, role: 'admin' | 'member' = 'admin', type = 'text/plain; charset=utf-8'): Promise<Response> =>
  fetch(`${base}${path}`, { method, headers: { authorization: await auth(OWNER, role), 'content-type': type }, ...(body === undefined ? {} : { body }) });

const REMOVED = [
  `/api/claude/sessions?project=${PROJECT}`,
  `/api/claude/sessions/${SESSION}?project=${PROJECT}`,
  `/api/claude/sessions/${SESSION}?project=${PROJECT}&raw=1`,
  `/api/claude/sessions/${SESSION}?project=${PROJECT}&limit=2`,
  `/api/claude/sessions/${SESSION}?project=${PROJECT}&tool=toolu_1`,
  `/api/claude//sessions//${SESSION}/?project=${PROJECT}&raw=1`,
  '/api/claude/projects',
  '/api/claude/nope',
  '/api/claude',
];

describe('the box serves no session listing, transcript, tool call, project or session write: Metro is their one source', () => {
  test('every removed route answers 404 for a read or a delete, like any unknown route, and reads nothing out', async () => {
    for (const path of REMOVED) {
      for (const method of ['GET', 'DELETE']) {
        const res = await call(method, path);
        expect([path, method, res.status]).toEqual([path, method, 404]);
        expect(await res.text()).not.toContain('sidebar');
      }
    }
    expect((await call('POST', `/api/claude/sessions/${SESSION}?project=${PROJECT}`, RAW)).status).toBe(404);
    expect(readFileSync(join(dir, 'projects', PROJECT, `${SESSION}.jsonl`), 'utf8')).toBe(RAW);
    expect(existsSync(join(dir, 'projects', PROJECT, SESSION))).toBe(true);
  });

  test('an import no longer writes a session file on the box: the PUT answers 404 and writes nothing', async () => {
    const moved = '22222222-2222-4333-8444-555555555555';
    for (const role of ['admin', 'member'] as const) expect((await call('PUT', `/api/claude/sessions/${moved}?project=-root`, RAW, role)).status).toBe(404);
    expect((await call('PUT', '/api/claude/projects', RAW)).status).toBe(404);
    expect(existsSync(join(dir, 'projects', '-root'))).toBe(false);
  });

  test('no sign-in gets 401, a preflight 204, and a method the box never takes 405', async () => {
    expect((await fetch(`${base}/api/claude/projects`)).status).toBe(401);
    expect((await fetch(`${base}/api/claude/sessions/${SESSION}`, { method: 'DELETE' })).status).toBe(401);
    expect((await fetch(`${base}/api/claude/projects`, { method: 'OPTIONS' })).status).toBe(204);
    expect((await call('PATCH', '/api/claude/projects')).status).toBe(405);
  });
});
