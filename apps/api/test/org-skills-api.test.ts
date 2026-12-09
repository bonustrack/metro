import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { dropAgentSkills } from '../src/db/skills.ts';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { ADMIN, AGENT, field, manifest, MEMBER, OTHER_AGENT, sha256, startSkills, STRANGER_AGENT, type SkillsTest } from './org-skills-fixture.ts';

let t: SkillsTest;

beforeAll(async () => {
  t = await startSkills();
}, PGLITE_START_MS);

beforeEach(async () => {
  await t.reset();
}, PGLITE_STEP_MS);

afterAll(async () => {
  await t.close();
});

interface Row { id: string; name: string; revision: number; size: number; origin: string; updatedBy: string | null; agents: string[]; description: string }

async function create(name = 'report', files?: unknown[]): Promise<Row> {
  const res = await t.call('POST', '/api/skills', { name, ...(files === undefined ? {} : { files }) });
  expect(res.status).toBe(200);
  return field<Row>(res.body, 'skill');
}

const blobCount = async (): Promise<number> => Number((await t.held.client.query<{ n: number }>('SELECT count(*)::int AS n FROM skill_blobs')).rows[0]?.n);

describe('who reads and who writes', () => {
  test('a member reads skills, only an admin creates, changes, gives or deletes one', async () => {
    const skill = await create();
    expect((await t.call('GET', '/api/skills', undefined, MEMBER)).status).toBe(200);
    expect((await t.call('GET', `/api/skills/${skill.id}`, undefined, MEMBER)).status).toBe(200);
    expect((await t.call('GET', `/api/skills/${skill.id}/files/SKILL.md`, undefined, MEMBER)).status).toBe(200);
    expect((await t.call('GET', `/api/agents/${AGENT}/skills`, undefined, MEMBER)).status).toBe(200);
    const writes: [string, string, unknown][] = [
      ['POST', '/api/skills', { name: 'other' }],
      ['PUT', `/api/skills/${skill.id}`, { revision: 1, files: [] }],
      ['POST', `/api/skills/${skill.id}/restore`, { revision: 1 }],
      ['PUT', `/api/skills/${skill.id}/agents`, { agents: [AGENT] }],
      ['PUT', `/api/skills/${skill.id}/uploads`, {}],
      ['DELETE', `/api/skills/${skill.id}`, undefined],
      ['POST', '/api/skill-sources', {}],
    ];
    for (const [method, path, body] of writes) {
      const res = await t.call(method, path, body, MEMBER);
      expect([path, res.status, res.body.error]).toEqual([path, 403, 'Only an admin of the organization can change skills.']);
    }
  });

  test("another organization's skill is not found, read or written", async () => {
    const skill = await create();
    for (const [method, path] of [['GET', `/api/skills/${skill.id}`], ['GET', `/api/skills/${skill.id}/files/SKILL.md`], ['DELETE', `/api/skills/${skill.id}`], ['PUT', `/api/skills/${skill.id}/agents`]]) {
      expect((await t.call(method ?? 'GET', path ?? '', method === 'PUT' ? { agents: [] } : undefined, ADMIN, TEST_STRANGER)).status).toBe(404);
    }
    expect(field<Row[]>((await t.call('GET', '/api/skills', undefined, ADMIN, TEST_STRANGER)).body, 'skills')).toEqual([]);
    expect((await t.call('GET', `/api/agents/${STRANGER_AGENT}/skills`)).status).toBe(404);
  });
});

describe('creating and reading a skill', () => {
  test('a new skill with no files starts from a SKILL.md template and lists with its size, revision and author', async () => {
    const skill = await create();
    expect(skill).toMatchObject({ name: 'report', origin: 'page', source: null, revision: 1, updatedBy: ADMIN, agents: [] });
    expect(skill.description).toBe('Say when the agent should use this skill.');
    const list = await t.call('GET', '/api/skills', undefined, MEMBER);
    expect(field<Row[]>(list.body, 'skills').map((row) => row.name)).toEqual(['report']);
    expect(list.body.usage).toBeNull();
    expect((await t.call('GET', '/api/skills')).body.usage).toEqual({ used: skill.size, limit: 24 * 1024 * 1024 });
    const read = await t.call('GET', `/api/skills/${skill.id}`, undefined, MEMBER);
    const files = field<{ path: string; type: string; text: string | null; executable: boolean }[]>(read.body, 'files');
    expect(files[0]).toMatchObject({ path: 'SKILL.md', type: 'text/markdown', executable: false });
    expect(files[0]?.text).toContain('name: report');
    expect(field<{ revision: number; createdBy: string }[]>(read.body, 'revisions')).toEqual([{ revision: 1, createdAt: t.clock.now, createdBy: ADMIN, size: skill.size }]);
  });

  test('files come as text or base64, text files are answered as text and others by name, type and size', async () => {
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(200)]);
    const skill = await create('report', [{ path: 'SKILL.md', text: manifest('report') }, { path: 'scripts/run.sh', text: 'echo hi\n', executable: true }, { path: 'assets/Form (fillable).pdf', base64: pdf.toString('base64') }]);
    const files = field<{ path: string; type: string; text: string | null; executable: boolean; size: number; sha256: string }[]>((await t.call('GET', `/api/skills/${skill.id}`)).body, 'files');
    expect(files.map((file) => [file.path, file.type, file.executable, file.text === null])).toEqual([
      ['SKILL.md', 'text/markdown', false, false],
      ['assets/Form (fillable).pdf', 'application/pdf', false, true],
      ['scripts/run.sh', 'application/x-sh', true, false],
    ]);
    expect(files[1]).toMatchObject({ size: pdf.length, sha256: sha256(pdf) });
    const download = await t.call('GET', `/api/skills/${skill.id}/files/assets/Form%20(fillable).pdf`, undefined, MEMBER);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-type')).toBe('application/pdf');
    expect(download.headers.get('content-disposition')).toContain('attachment');
    expect(download.bytes.equals(pdf)).toBe(true);
    const text = await t.call('GET', `/api/skills/${skill.id}/files/scripts/run.sh`);
    expect([text.headers.get('content-type'), text.bytes.toString()]).toEqual(['application/x-sh', 'echo hi\n']);
    expect((await t.call('GET', `/api/skills/${skill.id}/files/missing.txt`)).status).toBe(404);
  });

  test('contents are sealed in the database, never kept in the clear', async () => {
    await create('report', [{ path: 'SKILL.md', text: manifest('report', 'The secret word is zebra-castle.') }]);
    const rows = await t.held.client.query<{ body: string }>('SELECT body FROM skill_blobs');
    expect(rows.rows).toHaveLength(1);
    expect(JSON.stringify(rows.rows)).not.toContain('zebra-castle');
  });

  test('a check that fails is a 400 with its reason, a taken name a 409', async () => {
    expect((await t.call('POST', '/api/skills', { name: 'metro' })).body.error).toContain("Metro's own skills");
    expect((await t.call('POST', '/api/skills', { name: 'Bad Name' })).status).toBe(400);
    const refusals: [unknown[], string][] = [
      [[{ path: 'notes.md', text: 'x' }], 'A skill needs a SKILL.md file at its root.'],
      [[{ path: 'SKILL.md', text: manifest('other') }], 'The name in SKILL.md must be report, the name of the skill.'],
      [[{ path: 'SKILL.md', text: manifest('report', 'Run !`rm -rf /`') }], 'shell line'],
      [[{ path: 'SKILL.md', text: '---\nname: report\ndescription: x\nhooks: {}\n---\n' }], 'hooks or shell'],
      [[{ path: 'SKILL.md', text: manifest('report') }, { path: '../escape.sh', text: 'x' }], 'not a usable file path'],
      [[{ path: 'SKILL.md', text: manifest('report'), base64: 'eA==' }], 'exactly one of text, base64 or keep'],
      [[{ path: 'SKILL.md', base64: 'not base64!' }], 'not valid base64'],
      [[{ path: 'SKILL.md', keep: 'a'.repeat(64) }], 'no longer stores'],
    ];
    for (const [files, reason] of refusals) {
      const res = await t.call('POST', '/api/skills', { name: 'report', files });
      expect([res.status, res.body.error]).toEqual([400, expect.stringContaining(reason)]);
    }
    await create();
    expect((await t.call('POST', '/api/skills', { name: 'report' })).status).toBe(409);
  });

  test('a file over 5 MiB or a SKILL.md over 256 KiB is a 413', async () => {
    const big = Buffer.alloc(5 * 1024 * 1024 + 1, 1).toString('base64');
    const res = await t.call('POST', '/api/skills', { name: 'report', files: [{ path: 'SKILL.md', text: manifest('report') }, { path: 'big.bin', base64: big }] });
    expect([res.status, res.body.error]).toEqual([413, 'big.bin is larger than 5 MiB.']);
    const long = await t.call('POST', '/api/skills', { name: 'report', files: [{ path: 'SKILL.md', text: manifest('report', 'x'.repeat(256 * 1024)) }] });
    expect([long.status, long.body.error]).toEqual([413, 'SKILL.md is larger than 256 KiB.']);
  });
});

describe('revisions', () => {
  test('a new revision needs the current revision number, keeps every revision readable, and reuses unchanged contents', async () => {
    const skill = await create('report', [{ path: 'SKILL.md', text: manifest('report') }, { path: 'data.csv', text: 'a,b\n' }]);
    const before = await blobCount();
    const csv = sha256('a,b\n');
    const second = await t.call('PUT', `/api/skills/${skill.id}`, { revision: 1, files: [{ path: 'SKILL.md', text: manifest('report', 'Second version.') }, { path: 'data.csv', keep: csv }] });
    expect([second.status, field<number>(second.body.skill, 'revision')]).toEqual([200, 2]);
    expect(await blobCount()).toBe(before + 1);
    const stale = await t.call('PUT', `/api/skills/${skill.id}`, { revision: 1, files: [{ path: 'SKILL.md', text: manifest('report', 'Lost edit.') }] });
    expect([stale.status, stale.body.error]).toEqual([409, 'This skill changed since you opened it. Reload it and make your change again.']);
    const third = await t.call('PUT', `/api/skills/${skill.id}`, { revision: 2, files: [{ path: 'SKILL.md', text: manifest('report') }, { path: 'data.csv', text: 'a,b\n' }] });
    expect(field<number>(third.body.skill, 'revision')).toBe(3);
    expect(await blobCount()).toBe(before + 1);
    const old = await t.call('GET', `/api/skills/${skill.id}/revisions/2`, undefined, MEMBER);
    expect(field<{ text: string }[]>(old.body, 'files')[0]?.text).toContain('Second version.');
    expect(old.body).toMatchObject({ revision: 2, createdBy: ADMIN });
    const download = await t.call('GET', `/api/skills/${skill.id}/files/SKILL.md?revision=2`);
    expect(download.bytes.toString()).toContain('Second version.');
    expect((await t.call('GET', `/api/skills/${skill.id}/revisions/9`)).status).toBe(404);
    const revisions = field<{ revision: number }[]>((await t.call('GET', `/api/skills/${skill.id}`)).body, 'revisions');
    expect(revisions.map((row) => row.revision)).toEqual([3, 2, 1]);
  });

  test('the same files again make no new revision, and a restore brings an old one back as the newest', async () => {
    const skill = await create();
    const same = field<Row>((await t.call('PUT', `/api/skills/${skill.id}`, { revision: 1, files: [{ path: 'SKILL.md', keep: sha256(field<{ text: string }[]>((await t.call('GET', `/api/skills/${skill.id}`)).body, 'files')[0]?.text ?? '') }] })).body, 'skill');
    expect(same.revision).toBe(1);
    await t.call('PUT', `/api/skills/${skill.id}`, { revision: 1, files: [{ path: 'SKILL.md', text: manifest('report', 'Newer.') }] });
    const restored = await t.call('POST', `/api/skills/${skill.id}/restore`, { revision: 1 });
    expect(field<Row>(restored.body, 'skill')).toMatchObject({ revision: 3, description: 'Say when the agent should use this skill.' });
    expect((await t.call('POST', `/api/skills/${skill.id}/restore`, { revision: 7 })).status).toBe(404);
  });

  test('a large file goes first to uploads, answering its sha256, and a revision keeps it by that sha256', async () => {
    const skill = await create();
    const bytes = randomBytes(2 * 1024 * 1024);
    const upload = await t.call('PUT', `/api/skills/${skill.id}/uploads`, undefined, ADMIN, undefined, bytes);
    expect(upload.body).toEqual({ sha256: sha256(bytes), size: bytes.length });
    const skillMd = sha256(field<{ text: string }[]>((await t.call('GET', `/api/skills/${skill.id}`)).body, 'files')[0]?.text ?? '');
    const res = await t.call('PUT', `/api/skills/${skill.id}`, { revision: 1, files: [{ path: 'SKILL.md', keep: skillMd }, { path: 'model.bin', keep: sha256(bytes) }] });
    expect(field<Row>(res.body, 'skill').size).toBe(bytes.length + (skill.size));
    expect((await t.call('GET', `/api/skills/${skill.id}/files/model.bin`)).bytes.equals(bytes)).toBe(true);
    const tooBig = await t.call('PUT', `/api/skills/${skill.id}/uploads`, undefined, ADMIN, undefined, Buffer.alloc(5 * 1024 * 1024 + 1));
    expect([tooBig.status, tooBig.body.error]).toEqual([413, 'A file holds 5 MiB at most.']);
  });

  test('the organization limit counts every stored content and refuses a write over it', async () => {
    const skill = await create();
    t.deps.limits = { usage: skill.size + 100 };
    const res = await t.call('PUT', `/api/skills/${skill.id}`, { revision: 1, files: [{ path: 'SKILL.md', text: manifest('report', 'x'.repeat(200)) }] });
    expect([res.status, res.body.error]).toEqual([413, expect.stringContaining('every revision included')]);
    expect((await t.call('PUT', `/api/skills/${skill.id}/uploads`, undefined, ADMIN, undefined, randomBytes(101))).status).toBe(413);
  });
});

describe('giving skills to agents', () => {
  test('an admin gives a skill to agents of the organization only, and each agent lists it', async () => {
    const skill = await create();
    const res = await t.call('PUT', `/api/skills/${skill.id}/agents`, { agents: [OTHER_AGENT, AGENT, AGENT] });
    expect(res.body).toEqual({ agents: [AGENT, OTHER_AGENT] });
    expect(field<Row[]>((await t.call('GET', '/api/skills')).body, 'skills')[0]?.agents).toEqual([AGENT, OTHER_AGENT]);
    expect(field<Row[]>((await t.call('GET', `/api/agents/${AGENT}/skills`, undefined, MEMBER)).body, 'skills').map((row) => row.name)).toEqual(['report']);
    const stranger = await t.call('PUT', `/api/skills/${skill.id}/agents`, { agents: [AGENT, STRANGER_AGENT] });
    expect([stranger.status, stranger.body.error]).toEqual([400, `Agent ${STRANGER_AGENT} is not an agent of this organization.`]);
    expect((await t.call('PUT', `/api/skills/${skill.id}/agents`, { agents: [OTHER_AGENT] })).body).toEqual({ agents: [OTHER_AGENT] });
    expect(field<Row[]>((await t.call('GET', `/api/agents/${AGENT}/skills`)).body, 'skills')).toEqual([]);
  });

  test('an agent holds 64 skills and 32 MiB at most, checked when given and when a skill grows', async () => {
    t.deps.limits = { agentSkills: 2, agentBytes: 2000 };
    const one = await create('one');
    const two = await create('two');
    const three = await create('three');
    for (const skill of [one, two]) expect((await t.call('PUT', `/api/skills/${skill.id}/agents`, { agents: [AGENT] })).status).toBe(200);
    const full = await t.call('PUT', `/api/skills/${three.id}/agents`, { agents: [AGENT] });
    expect([full.status, full.body.error]).toEqual([413, `Agent ${AGENT} would have more than 2 skills.`]);
    const grow = await t.call('PUT', `/api/skills/${one.id}`, { revision: 1, files: [{ path: 'SKILL.md', text: manifest('one', 'x'.repeat(2000)) }] });
    expect([grow.status, grow.body.error]).toEqual([413, expect.stringContaining('MiB of skills')]);
  });

  test('moving an agent to another organization drops the skills it was given', async () => {
    const skill = await create();
    await t.call('PUT', `/api/skills/${skill.id}/agents`, { agents: [AGENT] });
    await t.held.db.transaction(async (tx) => {
      await tx.execute(sql`UPDATE agents SET owner = ${TEST_STRANGER} WHERE id = ${AGENT}`);
      await dropAgentSkills(tx, AGENT);
    });
    expect(field<Row[]>((await t.call('GET', '/api/skills')).body, 'skills')[0]?.agents).toEqual([]);
    expect((await t.held.client.query('SELECT 1 FROM skill_agents')).rows).toEqual([]);
    await t.held.db.execute(sql`UPDATE agents SET owner = ${TEST_OWNER} WHERE id = ${AGENT}`);
    expect(field<Row[]>((await t.call('GET', `/api/agents/${AGENT}/skills`)).body, 'skills')).toEqual([]);
  });
});

describe('deleting', () => {
  test('deleting a skill removes its revisions and the contents no other skill names', async () => {
    const shared = 'shared,data\n';
    const keep = await create('keep', [{ path: 'SKILL.md', text: manifest('keep') }, { path: 'data.csv', text: shared }]);
    const gone = await create('gone', [{ path: 'SKILL.md', text: manifest('gone') }, { path: 'data.csv', text: shared }]);
    expect(await blobCount()).toBe(3);
    expect((await t.call('DELETE', `/api/skills/${gone.id}`)).body).toEqual({ ok: true });
    expect(await blobCount()).toBe(2);
    expect((await t.call('GET', `/api/skills/${keep.id}/files/data.csv`)).bytes.toString()).toBe(shared);
    expect((await t.call('GET', `/api/skills/${gone.id}`)).status).toBe(404);
  });
});
