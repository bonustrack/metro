import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { createAgentToken } from '@metro-labs/connectors/db/agent-tokens';
import { enrollAgent, OWNER, PGLITE_START_MS, rpc, startApp, STRANGER, testDb, type TestAgent, type TestApp, type TestDb } from './helpers.ts';
import { grant, memberKey, PLAIN, seedPeople, toEveryone } from './member-fixture.ts';
import { addOrganizations, addRemote, addRevision, addSkill, manifest, usesOf } from './skills-fixture.ts';

const BOX = 'agent000001';
const VERSION = '2026-07-28';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe]);
const REPORT = manifest('report', 'argument-hint: "[month]"\n', 'Write the report for $ARGUMENTS.');
const WITH_BOM = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('a,b\n')]);

interface Entry {
  uri: string;
  frontmatter: Record<string, unknown>;
  resources: { uri: string; digest: string; size: number }[];
}

interface Answer {
  status: number;
  result: Record<string, unknown> & { skills?: Entry[]; skill?: Entry; contents?: { uri: string; mimeType: string; text?: string; blob?: string }[]; tools?: { name: string }[] };
  error?: { code: number; message: string; data?: Record<string, unknown> };
}

let held: TestDb;
let app: TestApp;
let box: TestAgent;
let key = '';

const META = { 'io.modelcontextprotocol/protocolVersion': VERSION, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };

const headersFor = (method: string, params: Record<string, unknown>): Record<string, string> => {
  const name = params.name ?? params.uri;
  return { 'mcp-protocol-version': VERSION, 'mcp-method': method, ...(typeof name === 'string' ? { 'mcp-name': name } : {}) };
};

async function ask(token: string, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = headersFor(method, params), meta: Record<string, unknown> = META): Promise<Answer> {
  const res = await rpc(app, token, { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: meta } }, headers);
  return { status: res.status, ...((await res.json()) as Omit<Answer, 'status'>) };
}

const list = async (token: string, meta?: Record<string, unknown>): Promise<Entry[]> => (await ask(token, 'skills/list', {}, undefined, meta)).result.skills ?? [];
const names = async (token: string, meta?: Record<string, unknown>): Promise<unknown[]> => (await list(token, meta)).map((entry) => entry.frontmatter.name);
const digest = (bytes: Buffer): string => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

beforeAll(async () => { held = await testDb(); }, PGLITE_START_MS);
beforeEach(async () => {
  await held.reset();
  await addOrganizations(held.db);
  box = await enrollAgent(held.db, BOX);
  key = (await addRemote(held.db, 'remote00001')).key;
  const files = [{ path: 'SKILL.md', bytes: REPORT }, { path: 'docs/my notes.md', bytes: Buffer.from('Notes\n') }, { path: 'logo.png', bytes: PNG }, { path: 'data.csv', bytes: WITH_BOM }];
  await addSkill(held.db, { id: 'skill000001', name: 'report', files, agents: [BOX, 'remote00001'] });
  await addSkill(held.db, { id: 'skill000002', name: 'deploy', files: [{ path: 'SKILL.md', bytes: manifest('deploy', 'disable-model-invocation: true\n') }], agents: ['remote00001'] });
  app = await startApp(held.db, () => Promise.reject(new Error('no vendor in this test')));
});
afterEach(async () => { await app.close(); });
afterAll(async () => { await held.close(); });

describe(`MCP ${VERSION}`, () => {
  test('server/discover declares the skills extension, and every result names the server and is complete', async () => {
    const { status, result } = await ask(key, 'server/discover');
    expect(status).toBe(200);
    expect(result).toMatchObject({ resultType: 'complete', supportedVersions: [VERSION], capabilities: { tools: {}, resources: {}, extensions: { 'io.modelcontextprotocol/skills': {} } }, cacheScope: 'private', _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'metro' } } });
    expect(String(result.instructions)).toContain('tool_search');
    expect((await ask(key, 'resources/list')).result).toMatchObject({ resultType: 'complete', resources: [], cacheScope: 'private' });
  });

  test('the tools stay, and answer the same as before', async () => {
    const tools = (await ask(key, 'tools/list')).result.tools?.map((tool) => tool.name) ?? [];
    for (const name of ['tool_search', 'tool_call', 'skill', 'skill_file']) expect(tools).toContain(name);
    expect(JSON.stringify((await ask(key, 'tools/call', { name: 'skill', arguments: { name: 'report' } })).result)).toContain('Write the report for');
  });

  test('a missing or different header, an unknown version and missing capabilities are 400, an unknown method 404', async () => {
    const good = headersFor('skills/list', {});
    for (const headers of [{ ...good, 'mcp-method': 'tools/list' }, { 'mcp-protocol-version': VERSION }, { ...good, 'mcp-protocol-version': '2025-11-25' }]) {
      const refused = await ask(key, 'skills/list', {}, headers);
      expect([refused.status, refused.error?.code]).toEqual([400, -32020]);
    }
    const uri = 'skill://report/SKILL.md';
    expect((await ask(key, 'resources/read', { uri }, { ...headersFor('resources/read', { uri }), 'mcp-name': 'skill://other/SKILL.md' })).error?.code).toBe(-32020);
    expect((await ask(key, 'resources/read', { uri }, { ...headersFor('resources/read', { uri }), 'mcp-name': `=?base64?${Buffer.from(uri).toString('base64')}?=` })).status).toBe(200);
    const later = await ask(key, 'skills/list', {}, { ...good, 'mcp-protocol-version': '2099-01-01' }, { ...META, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' });
    expect([later.status, later.error?.code, later.error?.data?.requested]).toEqual([400, -32022, '2099-01-01']);
    const bare = await ask(key, 'skills/list', {}, good, { 'io.modelcontextprotocol/protocolVersion': VERSION });
    expect([bare.status, bare.error?.code]).toEqual([400, -32602]);
    for (const method of ['ping', 'initialize', 'subscriptions/listen']) expect([(await ask(key, method)).status, (await ask(key, method)).error?.code]).toEqual([404, -32601]);
  });

  test('an older client is served as before, with no skill method', async () => {
    const old = await rpc(app, key, { jsonrpc: '2.0', id: 1, method: 'skills/list' }, { 'mcp-protocol-version': '2025-11-25' });
    expect(old.status).toBe(200);
    expect(((await old.json()) as Answer).error?.code).toBe(-32601);
  });
});

describe('skills over MCP', () => {
  test('skills/list gives each skill with its whole front matter and every file, digests of the exact bytes', async () => {
    const entries = await list(key);
    expect(entries.map((entry) => entry.frontmatter.name)).toEqual(['stage', 'deploy', 'report']);
    const report = entries.find((entry) => entry.uri === 'skill://report/SKILL.md');
    expect(report?.frontmatter).toEqual({ name: 'report', description: 'The report skill', 'argument-hint': '[month]' });
    expect(report?.resources).toContainEqual({ uri: 'skill://report/SKILL.md', digest: digest(REPORT), size: REPORT.length });
    expect(report?.resources).toContainEqual({ uri: 'skill://report/docs/my%20notes.md', digest: digest(Buffer.from('Notes\n')), size: 6 });
    expect(entries.find((entry) => entry.frontmatter.name === 'deploy')?.frontmatter['disable-model-invocation']).toBe(true);
    expect((await ask(key, 'skills/get', { uri: 'skill://report/SKILL.md' })).result.skill).toEqual(report as Entry);
  });

  test('every listed file reads back as the bytes its digest covers, built-in skills included', async () => {
    for (const file of (await list(key)).flatMap((entry) => entry.resources)) {
      const content = (await ask(key, 'resources/read', { uri: file.uri })).result.contents?.[0];
      const bytes = content?.text === undefined ? Buffer.from(content?.blob ?? '', 'base64') : Buffer.from(content.text, 'utf8');
      expect([file.uri, digest(bytes), bytes.length]).toEqual([file.uri, file.digest, file.size]);
    }
  });

  test('reading SKILL.md is one use; listing, skills/get and other files are not', async () => {
    await list(key);
    await ask(key, 'skills/get', { uri: 'skill://report/SKILL.md' });
    await ask(key, 'resources/read', { uri: 'skill://report/docs/my%20notes.md' });
    await ask(key, 'resources/read', { uri: 'skill://report/SKILL.md' });
    await usesOf(held.db, 1);
    await Bun.sleep(30);
    expect((await usesOf(held.db, 1)).map((use) => [use.skillName, use.origin, use.agent])).toEqual([['report', 'key', 'remote00001']]);
  });

  test('a new revision is served at once', async () => {
    const next = manifest('report', '', 'Second version.');
    await addRevision(held.db, 'skill000001', OWNER, 2, [{ path: 'SKILL.md', bytes: next }]);
    expect((await ask(key, 'skills/get', { uri: 'skill://report/SKILL.md' })).result.skill?.resources).toEqual([{ uri: 'skill://report/SKILL.md', digest: digest(next), size: next.length }]);
  });

  test('an address that is not a file of a held skill is -32602', async () => {
    await addSkill(held.db, { id: 'skill000003', name: 'boxonly', files: [{ path: 'SKILL.md', bytes: manifest('boxonly') }], agents: [BOX] });
    await addSkill(held.db, { id: 'skill000004', name: 'foreign', owner: STRANGER, files: [{ path: 'SKILL.md', bytes: manifest('foreign') }], agents: ['remote00001'] });
    expect(await names(key)).toEqual(['stage', 'deploy', 'report']);
    for (const uri of ['skill://boxonly/SKILL.md', 'skill://foreign/SKILL.md', 'skill://report/none.md', 'skill://report/%2e%2e/deploy/SKILL.md', 'skill://report/%zz', 'file:///etc/passwd', 'skill://stage/other.md']) expect([uri, (await ask(key, 'resources/read', { uri })).error?.code]).toEqual([uri, -32602]);
    for (const uri of ['skill://boxonly/SKILL.md', 'skill://report/docs/my%20notes.md', 7]) expect((await ask(key, 'skills/get', { uri })).error?.code).toBe(-32602);
  });

  test('a name the standard refuses is left out of the list and stays on the skill tool', async () => {
    for (const [id, name] of [['skill000005', 'odd--name'], ['skill000006', 'anthropic-skills']] as const) await addSkill(held.db, { id, name, files: [{ path: 'SKILL.md', bytes: manifest(name) }], agents: ['remote00001'] });
    expect(await names(key)).toEqual(['stage', 'deploy', 'report']);
    expect(JSON.stringify((await ask(key, 'tools/call', { name: 'skill', arguments: { name: 'odd--name' } })).result)).toContain('Do the task.');
  });

  test('only a box gets the revision, the executable files and the names the standard refuses', async () => {
    const files = [{ path: 'SKILL.md', bytes: manifest('odd--name') }, { path: 'run.sh', bytes: Buffer.from('echo hi\n'), executable: true }];
    await addSkill(held.db, { id: 'skill000005', name: 'odd--name', revision: 4, files, agents: [BOX, 'remote00001'] });
    const meta = (entries: Entry[]): unknown[][] => entries.map((entry) => [entry.frontmatter.name, (entry as Entry & { _meta?: unknown })._meta]);
    expect(meta(await list(box.token))).toContainEqual(['odd--name', { 'box.metro/revision': 4, 'box.metro/executable': ['run.sh'] }]);
    expect(meta(await list(key)).every((row) => row[1] === undefined)).toBe(true);
    expect(await names(key)).not.toContain('odd--name');
  });

  test('a key without the connectors scope gets no skill', async () => {
    const { token } = await createAgentToken(held.db, { owner: OWNER, agent: 'remote00001', label: 'Memory', createdBy: 'user_01TEST', now: Date.now(), scopes: ['memory'] });
    expect(await list(token)).toEqual([]);
    expect((await ask(token, 'resources/read', { uri: 'skill://report/SKILL.md' })).error?.code).toBe(-32602);
  });

  test('a chat turn of a box gets only the skills its askers may use', async () => {
    expect(await names(box.token)).toEqual(['report']);
    await seedPeople(held.db);
    const chat = { ...META, 'box.metro/chat': { users: [PLAIN] } };
    expect(await names(box.token, chat)).toEqual([]);
    await grant(held.db, { skill: 'skill000001' }, toEveryone);
    expect(await names(box.token, chat)).toEqual(['report']);
  });

  test("a person's own key gets the skills shared with that person", async () => {
    await seedPeople(held.db);
    const { key: own } = await memberKey(held.db, PLAIN);
    expect(await names(own)).not.toContain('report');
    await grant(held.db, { skill: 'skill000001' }, toEveryone);
    expect(await names(own)).toContain('report');
  });
});
