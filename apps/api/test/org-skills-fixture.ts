import { createHash, randomBytes, randomInt } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { sql } from 'drizzle-orm';
import { handleSkillsApiRequest, type SkillsApiDeps } from '../src/skills/api.ts';
import type { SkillLimits } from '@metro-labs/connectors/skill-save';
import { bearer, testKeys, TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { shareWithEveryone } from './everyone-fixture.ts';
import { addAgent, testDb, type TestDb } from './pglite-db.ts';

export const ADMIN = 'user_01SKILLADMIN';
export const MEMBER = 'user_01SKILLMEMBER';
export const AGENT = 'agent000001';
export const OTHER_AGENT = 'agent000002';
export const STRANGER_AGENT = 'agent000003';
export const TOKEN = `github_pat_${'x'.repeat(30)}`;
export const COMMIT = 'c'.repeat(40);

const ROLES: Record<string, 'admin' | 'member'> = { [ADMIN]: 'admin', [MEMBER]: 'member' };

export interface Answer {
  status: number;
  body: Record<string, unknown>;
  headers: Headers;
  bytes: Buffer;
}

export const manifest = (name: string, body = 'Do the task.'): string => `---\nname: ${name}\ndescription: The ${name} skill\n---\n${body}\n`;

const gitSha = (bytes: Buffer): string => createHash('sha1').update(`blob ${String(bytes.length)}\0`).update(bytes).digest('hex');

export class FakeGitHub {
  files = new Map<string, Buffer>([['report/SKILL.md', Buffer.from(manifest('report'))], ['report/scripts/run.sh', Buffer.from('echo hi\n')]]);
  executables = new Set(['report/scripts/run.sh']);
  commit = COMMIT;
  status = 200;
  readonly urls: string[] = [];

  fetch = (url: string, init: RequestInit): Promise<Response> => {
    this.urls.push(url);
    if (this.status !== 200) return Promise.resolve(new Response('no', { status: this.status }));
    if (new Headers(init.headers).get('authorization') !== `Bearer ${TOKEN}`) return Promise.resolve(new Response('no', { status: 401 }));
    return Promise.resolve(this.answer(new URL(url).pathname.replace('/repos/example/skills', '')));
  };

  private rows(): { path: string; type: string; mode: string; sha: string; size: number }[] {
    return [...this.files].map(([path, bytes]) => ({ path, type: 'blob', mode: this.executables.has(path) ? '100755' : '100644', sha: gitSha(bytes), size: bytes.length }));
  }

  private answer(path: string): Response {
    if (path === '') return Response.json({ id: 42, full_name: 'example/skills' });
    if (path.startsWith('/commits/')) return new Response(this.commit);
    if (path === `/git/commits/${this.commit}`) return Response.json({ sha: this.commit, tree: { sha: 'e'.repeat(40) } });
    if (path === `/git/trees/${'e'.repeat(40)}`) return Response.json({ truncated: false, tree: [{ path: 'skills', type: 'tree', mode: '040000', sha: 'f'.repeat(40), size: 0 }] });
    if (path === `/git/trees/${'f'.repeat(40)}`) return Response.json({ truncated: false, tree: this.rows() });
    const row = this.rows().find((entry) => path === `/git/blobs/${entry.sha}`);
    const bytes = row === undefined ? undefined : this.files.get(row.path);
    if (bytes === undefined) return new Response('unknown', { status: 404 });
    return Response.json({ encoding: 'base64', size: bytes.length, content: bytes.toString('base64') });
  }
}

export interface SkillsTest {
  held: TestDb;
  deps: SkillsApiDeps & { limits: Partial<SkillLimits> };
  github: FakeGitHub;
  clock: { now: number };
  base: string;
  call: (method: string, path: string, body?: unknown, who?: string, org?: string, raw?: Buffer) => Promise<Answer>;
  shared: { all: boolean };
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

export async function startSkills(): Promise<SkillsTest> {
  const held = await testDb();
  const github = new FakeGitHub();
  const clock = { now: Date.parse('2026-12-02T09:00:00.000Z') };
  const seal = randomBytes(32);
  const deps: SkillsTest['deps'] = { keys: await testKeys(), organizations: () => Promise.resolve([]), db: () => held.db, seal: () => seal, fetch: (url, init) => github.fetch(url, init), now: () => clock.now, limits: {} };
  const server: Server = createServer((req, res) => {
    if (!handleSkillsApiRequest(req, res, deps)) res.writeHead(404).end();
  });
  const port = randomInt(10_000, 30_000);
  await new Promise<void>((resolve) => {
    server.listen(port, '127.0.0.1', resolve);
  });
  const base = `http://127.0.0.1:${String(port)}`;
  const shared = { all: true };
  const call: SkillsTest['call'] = async (method, path, body, who = ADMIN, org = TEST_OWNER, raw) => {
    if (shared.all && (ROLES[who] ?? 'member') === 'member') await shareWithEveryone(held.db, org);
    const headers: Record<string, string> = { authorization: await bearer({ sub: who, org_id: org, role: ROLES[who] ?? 'member' }) };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${base}${path}`, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
    const bytes = Buffer.from(await res.arrayBuffer());
    const json = res.headers.get('content-type')?.startsWith('application/json') === true ? (JSON.parse(bytes.toString('utf8')) as Record<string, unknown>) : {};
    return { status: res.status, body: json, headers: res.headers, bytes };
  };
  const reset = async (): Promise<void> => {
    await held.reset();
    shared.all = true;
    for (const org of [TEST_OWNER, TEST_STRANGER]) await held.db.execute(sql`INSERT INTO organizations (id, slug, created_at, updated_at) VALUES (${org}, ${org.toLowerCase()}, 'now', 'now')`);
    await addAgent(held.db, AGENT, TEST_OWNER);
    await addAgent(held.db, OTHER_AGENT, TEST_OWNER);
    await addAgent(held.db, STRANGER_AGENT, TEST_STRANGER);
    deps.limits = {};
    github.files = new Map([['report/SKILL.md', Buffer.from(manifest('report'))], ['report/scripts/run.sh', Buffer.from('echo hi\n')]]);
    github.commit = COMMIT;
    github.status = 200;
    clock.now = Date.parse('2026-12-02T09:00:00.000Z');
  };
  return {
    held,
    deps,
    github,
    clock,
    base,
    call,
    shared,
    reset,
    close: async () => {
      server.close();
      await held.close();
    },
  };
}

export const field = <T>(value: unknown, key: string): T => (value as Record<string, T>)[key] as T;

export const sha256 = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
