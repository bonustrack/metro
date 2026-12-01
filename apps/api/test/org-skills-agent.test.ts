import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { generateKeyPairSync, randomInt, type KeyObject } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { skillSetHash } from '@metro-labs/core/skill-source';
import { agentKeyId, rawPublicKey, signAgentRequest } from '@metro-labs/http/agent-signature';
import { AgentAuth } from '@metro-labs/connectors/agent-auth';
import { agentKeyStore, leaveOrganization } from '@metro-labs/connectors/db/agent-keys';
import { agentNonceStore } from '@metro-labs/connectors/db/agent-nonces';
import { handleAgentSkillsRequest, type AgentSkillsDeps } from '../src/skills/agent-api.ts';
import { importSkills } from '../src/skills/import.ts';
import { TEST_OWNER } from './identity-helper.ts';
import { addRemoteAgent, PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { AGENT, field, manifest, OTHER_AGENT, sha256, startSkills, TOKEN, type SkillsTest } from './org-skills-fixture.ts';

const SET = '/api/agents/skills';
const IMPORT = '/api/agents/skills/import';
const SOURCE = { repository: 'example/skills', ref: 'main', folder: 'skills', token: TOKEN };

interface Key { id: string; signing: KeyObject }
interface File { path: string; sha256: string; size: number; executable: boolean; base64: string }
interface Delivered { set: string; same?: true; skills: { name: string; description: string; revision: number; files: File[] }[] }
interface Answer { imported: { name: string; as: string; id: string }[]; refused: { name: string; reason: string }[]; source: { id: string | null; status: string; problem: string | null } | null }
interface Row { id: string; name: string; origin: string; agents: string[] }

let t: SkillsTest;
let server: Server;
let host: string;
let ours: Key;

beforeAll(async () => {
  t = await startSkills();
  const deps: AgentSkillsDeps = { ...t.deps, identities: agentKeyStore(() => t.held.db), nonces: agentNonceStore(() => t.held.db, () => t.clock.now), auth: new AgentAuth('', () => t.clock.now) };
  server = createServer((req, res) => {
    if (!handleAgentSkillsRequest(req, res, deps)) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => {
    server.listen(randomInt(10_000, 30_000), '127.0.0.1', resolve);
  });
  host = `127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  deps.auth = new AgentAuth(host, () => t.clock.now);
}, PGLITE_START_MS);

async function enroll(agent: string, owner = TEST_OWNER): Promise<Key> {
  const pair = generateKeyPairSync('ed25519');
  const signingKey = rawPublicKey(pair.publicKey);
  const id = agentKeyId(signingKey);
  await agentKeyStore(() => t.held.db).enroll({ agent, owner, keyId: id, signingKey, enrolledBy: 'user_01TEST', enrolledAt: new Date().toISOString() });
  return { id, signing: pair.privateKey };
}

beforeEach(async () => {
  await t.reset();
  ours = await enroll(AGENT);
}, PGLITE_STEP_MS);

afterAll(async () => {
  server.close();
  await t.close();
});

async function signed(path: string, body: unknown, key: Key = ours, headers: Record<string, string> = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const text = JSON.stringify(body);
  const authorization = signAgentRequest({ method: 'POST', host, path, body: Buffer.from(text) }, key.signing, key.id, t.clock.now);
  const res = await fetch(`http://${host}${path}`, { method: 'POST', headers: { authorization, 'content-type': 'application/json', ...headers }, body: text });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function create(name: string, files?: unknown[], agents: string[] = [AGENT]): Promise<Row> {
  const made = field<Row>((await t.call('POST', '/api/skills', { name, ...(files === undefined ? {} : { files }) })).body, 'skill');
  if (agents.length > 0) expect((await t.call('PUT', `/api/skills/${made.id}/agents`, { agents })).status).toBe(200);
  return made;
}

const delivered = async (have: string | null = null, key: Key = ours): Promise<Delivered> => {
  const res = await signed(SET, { have }, key);
  expect(res.status).toBe(200);
  return res.body as unknown as Delivered;
};

const skills = async (): Promise<Row[]> => field<Row[]>((await t.call('GET', '/api/skills')).body, 'skills');
const text = (value: string): string => Buffer.from(value).toString('base64');
const local = (name: string, body = 'Do the task.', extra: { path: string; base64: string; executable: boolean }[] = []): unknown => ({
  name,
  files: [{ path: 'SKILL.md', base64: text(manifest(name, body)), executable: false }, ...extra],
});
const imported = async (body: unknown): Promise<Answer> => {
  const res = await signed(IMPORT, body);
  expect(res.status).toBe(200);
  return res.body as unknown as Answer;
};

describe('the agent skill set', () => {
  test('only a signed agent request from outside a browser reads it', async () => {
    const unsigned = await fetch(`http://${host}${SET}`, { method: 'POST', body: '{}' });
    expect(unsigned.status).toBe(401);
    expect((await signed(SET, { have: null }, ours, { origin: 'https://metro.box' })).status).toBe(403);
    expect((await fetch(`http://${host}${SET}`)).status).toBe(405);
    expect((await signed(SET, { have: 'nope' })).status).toBe(400);
    expect(await delivered()).toEqual({ set: skillSetHash([]), skills: [] });
  });

  test('answers the whole set with its hash and contents, then same while nothing changed', async () => {
    await create('report', [{ path: 'SKILL.md', text: manifest('report') }, { path: 'scripts/run.sh', text: 'echo hi\n', executable: true }]);
    await create('notes');
    const first = await delivered();
    expect(first.skills.map((skill) => [skill.name, skill.revision])).toEqual([['notes', 1], ['report', 1]]);
    const report = first.skills[1];
    expect(report?.description).toBe('The report skill');
    expect(report?.files.map((file) => [file.path, file.executable, Buffer.from(file.base64, 'base64').toString('utf8')])).toEqual([['SKILL.md', false, manifest('report')], ['scripts/run.sh', true, 'echo hi\n']]);
    expect(report?.files[1]).toMatchObject({ sha256: sha256('echo hi\n'), size: 8 });
    expect(first.set).toBe(skillSetHash(first.skills));
    expect(await delivered(first.set)).toEqual({ same: true } as unknown as Delivered);
    const row = (await skills()).find((skill) => skill.name === 'report');
    await t.call('PUT', `/api/skills/${row?.id ?? ''}`, { revision: 1, files: [{ path: 'SKILL.md', text: manifest('report', 'Changed.') }] });
    const next = await delivered(first.set);
    expect(next.set).not.toBe(first.set);
    expect(next.skills.find((skill) => skill.name === 'report')?.revision).toBe(2);
  });

  test("never holds another agent's skill, and a key moved out of the organization reads nothing", async () => {
    await create('mine');
    await create('theirs', undefined, [OTHER_AGENT]);
    await create('nobody', undefined, []);
    expect((await delivered()).skills.map((skill) => skill.name)).toEqual(['mine']);
    const other = await enroll(OTHER_AGENT);
    expect((await delivered(null, other)).skills.map((skill) => skill.name)).toEqual(['theirs']);
    await t.held.db.transaction((tx) => leaveOrganization(tx, AGENT));
    const refused = await signed(SET, { have: null });
    expect([refused.status, refused.body.code]).toEqual([401, 'agent_key_missing']);
  });
});

describe('the one-time import', () => {
  test('saves the skills given to this agent only, and a repeat answers the first answer and saves nothing', async () => {
    const run = { path: 'scripts/run.sh', base64: text('echo hi\n'), executable: true };
    const answer = await imported({ skills: [local('report', 'Do the task.', [run])], source: null });
    expect(answer.refused).toEqual([]);
    expect(answer.source).toBeNull();
    expect(answer.imported.map(({ name, as }) => [name, as])).toEqual([['report', 'report']]);
    const [row] = await skills();
    expect(row).toMatchObject({ id: answer.imported[0]?.id, name: 'report', origin: 'import', agents: [AGENT] });
    const set = await delivered();
    expect(set.skills[0]?.files.find((file) => file.path === 'scripts/run.sh')?.executable).toBe(true);
    const again = await imported({ skills: [local('other')], source: null });
    expect(again).toEqual(answer);
    expect((await skills()).map((skill) => skill.name)).toEqual(['report']);
  });

  test('a name the organization has: the same files reuse that skill, other files get the agent slug, then -2', async () => {
    const same = await create('shared', [{ path: 'SKILL.md', text: manifest('shared') }], [OTHER_AGENT]);
    await create('report', [{ path: 'SKILL.md', text: manifest('report', 'The team version.') }], []);
    await create('notes', [{ path: 'SKILL.md', text: manifest('notes', 'The team version.') }], []);
    await create('notes-agent000001', [{ path: 'SKILL.md', text: manifest('notes-agent000001', 'Someone else.') }], []);
    const answer = await imported({ skills: [local('shared'), local('report'), local('notes')], source: null });
    expect(answer.imported.map(({ name, as }) => [name, as])).toEqual([['notes', 'notes-agent000001-2'], ['report', 'report-agent000001'], ['shared', 'shared']]);
    expect(answer.imported.find((row) => row.name === 'shared')?.id).toBe(same.id);
    const rows = await skills();
    expect(rows.find((row) => row.name === 'shared')?.agents).toEqual([AGENT, OTHER_AGENT]);
    expect(rows.find((row) => row.name === 'report')?.agents).toEqual([]);
    const set = await delivered();
    expect(set.skills.map((skill) => skill.name)).toEqual(['notes-agent000001-2', 'report-agent000001', 'shared']);
    const renamed = set.skills.find((skill) => skill.name === 'report-agent000001')?.files[0]?.base64 ?? '';
    expect(Buffer.from(renamed, 'base64').toString('utf8')).toBe(manifest('report').replace('name: report', 'name: report-agent000001'));
  });

  test('a skill that fails the checks is refused with its reason and the others are imported', async () => {
    const answer = await imported({
      skills: [local('good'), local('memory'), { name: 'broken', files: [{ path: 'SKILL.md', base64: text('no front matter\n'), executable: false }] }, { name: 'empty', files: 'nope' }],
      source: null,
    });
    expect(answer.imported.map((row) => row.as)).toEqual(['good']);
    expect(answer.refused).toEqual([
      { name: 'broken', reason: 'SKILL.md must start with a front matter block between two --- lines.' },
      { name: 'empty', reason: 'files must be a list.' },
      { name: 'memory', reason: "The name memory belongs to one of Metro's own skills. Choose another name." },
    ]);
  });

  test('the GitHub source is created, synced during the request and its skills are given to this agent', async () => {
    const answer = await imported({ skills: [], source: SOURCE });
    expect(answer.source).toMatchObject({ status: 'ok', problem: null });
    const sources = field<{ id: string; repository: string; skills: number }[]>((await t.call('GET', '/api/skill-sources')).body, 'sources');
    expect(sources).toMatchObject([{ id: answer.source?.id, repository: 'example/skills', skills: 1 }]);
    expect((await skills()).map((row) => [row.name, row.origin, row.agents])).toEqual([['report', 'github', [AGENT]]]);
    expect(JSON.stringify(await t.held.client.query('SELECT * FROM skill_imports'))).not.toContain(TOKEN);
    const other = await enroll(OTHER_AGENT);
    const res = await signed(IMPORT, { skills: [], source: SOURCE }, other);
    expect((res.body as unknown as Answer).source?.id).toBe(answer.source?.id ?? '');
    expect((await skills())[0]?.agents).toEqual([AGENT, OTHER_AGENT]);
  });

  test('a source that does not sync is kept with its problem and gives nothing', async () => {
    t.github.status = 500;
    const answer = await imported({ skills: [local('report')], source: SOURCE });
    expect(answer.source).toMatchObject({ status: 'error' });
    expect(answer.source?.problem).not.toBeNull();
    expect((await skills()).map((row) => [row.name, row.origin])).toEqual([['report', 'import']]);
    expect(field<{ status: string }[]>((await t.call('GET', '/api/skill-sources')).body, 'sources')).toMatchObject([{ status: 'error' }]);
  });

  test('an agent without a server has nothing to import', async () => {
    await addRemoteAgent(t.held.db, 'remote00001', TEST_OWNER);
    const refused = await importSkills(t.deps, TEST_OWNER, 'remote00001', { skills: [], source: null }).then(() => null, (err: unknown) => err);
    expect(refused).toMatchObject({ status: 409 });
  });
});
