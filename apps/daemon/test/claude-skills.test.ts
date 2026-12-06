import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleClaudeRequest } from '../src/claude/api.js';
import { auth } from './identity-helper.ts';

const OWNER = '0xef8305e140ac520225daf050e2f71d5fbcc543e7';
const SKILL = ['---', 'name: morning', 'description: the morning routine', '---', '', 'Do the thing.', ''].join('\n');

let dir = '';
let server: Server;
let base = '';

const call = async (method: string, path: string, role: 'admin' | 'member' = 'admin', body?: unknown): Promise<Response> =>
  fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: await auth(OWNER, role) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'metro-claude-skills-'));
  mkdirSync(join(dir, 'skills', 'morning'), { recursive: true });
  writeFileSync(join(dir, 'skills', 'morning', 'SKILL.md'), SKILL);
  server = createServer((req, res) => {
    if (handleClaudeRequest(req, res, { dir: () => dir })) return;
    res.writeHead(404).end();
  });
  await new Promise<void>((done) => {
    server.listen(10000 + Math.floor(Math.random() * 19000), '127.0.0.1', done);
  });
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  rmSync(dir, { recursive: true, force: true });
});

describe('the skills of this machine are no longer served', () => {
  test('the listing, its sync, the editor and the GitHub source are gone, and the folder is left as it is', async () => {
    for (const role of ['admin', 'member'] as const) {
      expect((await call('GET', '/api/claude/skills', role)).status).toBe(404);
      expect((await call('POST', '/api/claude/skills/sync', role)).status).toBe(405);
    }
    expect((await call('GET', '/api/claude/skills/user:morning')).status).toBe(404);
    expect((await call('PUT', '/api/claude/skills/user:morning', 'admin', { text: 'new' })).status).toBe(405);
    expect((await call('POST', '/api/claude/skills', 'admin', { name: 'ship-it' })).status).toBe(405);
    expect((await call('DELETE', '/api/claude/skills/user:morning')).status).toBe(405);
    for (const method of ['GET', 'PUT', 'POST', 'DELETE']) expect((await call(method, '/api/claude/skill-source')).status).toBe(method === 'GET' ? 404 : 405);
    expect(readdirSync(join(dir, 'skills'))).toEqual(['morning']);
    expect(readFileSync(join(dir, 'skills', 'morning', 'SKILL.md'), 'utf8')).toBe(SKILL);
  });

  test('no session reads nothing', async () => {
    expect((await fetch(`${base}/api/claude/skills`)).status).toBe(401);
  });
});
