import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { newId } from '@metro-labs/core/ids';
import { openBytes } from '@metro-labs/connectors/secrets';
import { copyOrganizations } from '../src/organization-copy.ts';
import { COPY_SKILLS_MAX } from '../src/skills/copy.ts';
import { SKILLS_USAGE_MAX } from '@metro-labs/connectors/skill-save';
import { TEST_OWNER, TEST_STRANGER } from './identity-helper.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { ADMIN, AGENT, field, manifest, MEMBER, sha256, startSkills, TOKEN, type Answer, type SkillsTest } from './org-skills-fixture.ts';

let t: SkillsTest;
let memberships: { id: string; role: string | null }[];
let asked: string[];

interface Row { id: string; name: string; origin: string; source: string | null; revision: number; size: number; updatedBy: string | null; agents: string[] }
interface File { path: string; sha256: string; executable: boolean; size: number; text: string | null }
interface Copied { organization: string; copied: { id: string; name: string; copy: string }[]; skipped: { id: string; name: string | null; reason: string }[] }

const REFUSAL = 'Copying skills needs active admin membership in both organizations.';

beforeAll(async () => {
  t = await startSkills();
}, PGLITE_START_MS);

beforeEach(async () => {
  await t.reset();
  memberships = [{ id: TEST_OWNER, role: 'admin' }, { id: TEST_STRANGER, role: 'admin' }];
  asked = [];
  t.deps.organizations = (user) => {
    asked.push(user);
    return Promise.resolve(memberships);
  };
}, PGLITE_STEP_MS);

afterAll(async () => {
  await t.close();
});

async function create(name: string, files?: unknown[], org = TEST_OWNER): Promise<Row> {
  const res = await t.call('POST', '/api/skills', { name, ...(files === undefined ? {} : { files }) }, ADMIN, org);
  expect(res.status).toBe(200);
  return field<Row>(res.body, 'skill');
}

const copy = (skills: unknown, organization: unknown = TEST_STRANGER, who = ADMIN): Promise<Answer> => t.call('POST', '/api/skills/copy', { organization, skills }, who);
const list = async (org: string): Promise<Row[]> => field<Row[]>((await t.call('GET', '/api/skills', undefined, ADMIN, org)).body, 'skills');
const filesOf = async (id: string, org: string): Promise<File[]> => field<File[]>((await t.call('GET', `/api/skills/${id}`, undefined, ADMIN, org)).body, 'files');
const blobs = async (owner: string): Promise<Map<string, string>> =>
  new Map((await t.held.client.query<{ sha256: string; body: string }>('SELECT sha256, body FROM skill_blobs WHERE owner = $1', [owner])).rows.map((row) => [row.sha256, row.body]));
const key = (): Buffer => t.deps.seal() ?? Buffer.alloc(0);

function copied(res: Answer): Copied {
  expect([res.status, res.body.error]).toEqual([200, undefined]);
  return res.body as unknown as Copied;
}

describe('copying skills to another organization', () => {
  test('every file of the current revision is copied and sealed again for the other organization; the source is untouched', async () => {
    const picture = randomBytes(4096);
    const alpha = await create('alpha', [
      { path: 'SKILL.md', text: manifest('alpha', 'First version.') },
      { path: 'scripts/run.sh', text: 'echo hi\n', executable: true },
      { path: 'assets/logo.png', base64: picture.toString('base64') },
    ]);
    const next = await t.call('PUT', `/api/skills/${alpha.id}`, { revision: 1, files: [{ path: 'SKILL.md', text: manifest('alpha', 'Second version.') }, { path: 'scripts/run.sh', keep: sha256('echo hi\n') }, { path: 'assets/logo.png', keep: sha256(picture) }] });
    expect(next.status).toBe(200);
    expect((await t.call('PUT', `/api/skills/${alpha.id}/agents`, { agents: [AGENT] })).status).toBe(200);
    const beta = await create('beta');
    const before = { skills: await list(TEST_OWNER), files: await filesOf(alpha.id, TEST_OWNER), blobs: await blobs(TEST_OWNER) };

    const answer = copied(await copy([alpha.id, beta.id, alpha.id]));
    expect(asked).toEqual([ADMIN]);
    expect(answer.organization).toBe(TEST_STRANGER);
    expect(answer.skipped).toEqual([]);
    expect(answer.copied.map((row) => [row.id, row.name])).toEqual([[alpha.id, 'alpha'], [beta.id, 'beta']]);

    const there = await list(TEST_STRANGER);
    expect(there.map((row) => [row.name, row.origin, row.source, row.revision, row.updatedBy, row.agents])).toEqual([['alpha', 'page', null, 1, ADMIN, []], ['beta', 'page', null, 1, ADMIN, []]]);
    expect(there.map((row) => row.id)).toEqual(answer.copied.map((row) => row.copy));
    expect(there.find((row) => row.name === 'alpha')?.size).toBe(before.skills.find((row) => row.name === 'alpha')?.size);
    const copyOfAlpha = answer.copied[0]?.copy ?? '';
    expect(await filesOf(copyOfAlpha, TEST_STRANGER)).toEqual(before.files);
    expect(before.files.find((file) => file.path === 'SKILL.md')?.text).toContain('Second version.');
    expect(before.files.find((file) => file.path === 'scripts/run.sh')?.executable).toBe(true);
    expect((await t.call('GET', `/api/skills/${copyOfAlpha}/files/assets/logo.png`, undefined, MEMBER, TEST_STRANGER)).bytes.equals(picture)).toBe(true);
    expect(field<unknown[]>((await t.call('GET', `/api/skills/${copyOfAlpha}`, undefined, ADMIN, TEST_STRANGER)).body, 'revisions')).toHaveLength(1);

    const sealed = await blobs(TEST_STRANGER);
    const shas = new Set([...before.files.map((file) => file.sha256), ...(await filesOf(answer.copied[1]?.copy ?? '', TEST_STRANGER)).map((file) => file.sha256)]);
    expect(new Set(sealed.keys())).toEqual(shas);
    for (const [sha, body] of sealed) {
      expect(body).not.toBe(before.blobs.get(sha));
      expect(sha256(openBytes(key(), TEST_STRANGER, sha, body, 'skill'))).toBe(sha);
      expect(() => openBytes(key(), TEST_OWNER, sha, body, 'skill')).toThrow();
    }

    expect(await list(TEST_OWNER)).toEqual(before.skills);
    expect(await blobs(TEST_OWNER)).toEqual(before.blobs);
    expect(field<unknown[]>((await t.call('GET', `/api/skills/${alpha.id}`)).body, 'revisions')).toHaveLength(2);
  });

  test('a skill from a GitHub source becomes a plain skill there, with no source, which an admin can edit', async () => {
    expect((await t.call('POST', '/api/skill-sources', { repository: 'example/skills', ref: 'main', folder: 'skills', token: TOKEN })).status).toBe(200);
    const [report] = await list(TEST_OWNER);
    expect(report).toMatchObject({ name: 'report', origin: 'github' });
    const answer = copied(await copy([report?.id]));
    const [there] = await list(TEST_STRANGER);
    expect(there).toMatchObject({ id: answer.copied[0]?.copy, name: 'report', origin: 'page', source: null, revision: 1 });
    expect((await filesOf(there?.id ?? '', TEST_STRANGER)).map((file) => [file.path, file.executable])).toEqual([['SKILL.md', false], ['scripts/run.sh', true]]);
    const edit = await t.call('PUT', `/api/skills/${there?.id ?? ''}`, { revision: 1, files: [{ path: 'SKILL.md', text: manifest('report', 'Edited there.') }] }, ADMIN, TEST_STRANGER);
    expect(edit.status).toBe(200);
    expect((await t.call('PUT', `/api/skills/${report?.id ?? ''}`, { revision: 1, files: [{ path: 'SKILL.md', text: manifest('report') }] })).status).toBe(409);
  });

  test('a name the other organization already has is skipped and kept as it is, while the others are copied', async () => {
    const alpha = await create('alpha');
    const beta = await create('beta');
    const theirs = await create('alpha', [{ path: 'SKILL.md', text: manifest('alpha', 'Their own.') }], TEST_STRANGER);
    const gone = newId();
    const answer = copied(await copy([alpha.id, gone, beta.id]));
    expect(answer.copied.map((row) => row.name)).toEqual(['beta']);
    expect(answer.skipped).toEqual([
      { id: alpha.id, name: 'alpha', reason: 'The other organization already has a skill with this name.' },
      { id: gone, name: null, reason: 'This skill is no longer in this organization.' },
    ]);
    const there = await list(TEST_STRANGER);
    expect(there.map((row) => row.name)).toEqual(['alpha', 'beta']);
    expect(there.find((row) => row.name === 'alpha')).toMatchObject({ id: theirs.id, revision: 1 });
    expect((await filesOf(theirs.id, TEST_STRANGER))[0]?.text).toContain('Their own.');
  });

  test('a skill that fails the checks today is skipped alone, leaving nothing behind, and the others are copied', async () => {
    const odd = await create('odd', [{ path: 'SKILL.md', text: manifest('odd') }, { path: 'notes/odd.txt', text: 'only odd has this\n' }]);
    const fine = await create('fine');
    await t.held.client.query("UPDATE skills SET name = 'renamed' WHERE id = $1", [odd.id]);
    const answer = copied(await copy([odd.id, fine.id]));
    expect(answer.copied.map((row) => row.name)).toEqual(['fine']);
    expect(answer.skipped).toHaveLength(1);
    expect(answer.skipped[0]).toMatchObject({ id: odd.id, name: 'renamed' });
    expect(answer.skipped[0]?.reason).toContain('name');
    expect((await list(TEST_STRANGER)).map((row) => row.name)).toEqual(['fine']);
    expect((await blobs(TEST_STRANGER)).has(sha256('only odd has this\n'))).toBe(false);
  });
});

describe('who may copy, and what is refused', () => {
  test('only an admin of both organizations copies', async () => {
    const alpha = await create('alpha');
    memberships = [{ id: TEST_OWNER, role: 'admin' }, { id: TEST_STRANGER, role: 'member' }];
    expect([(await copy([alpha.id])).status, (await copy([alpha.id])).body.error]).toEqual([403, REFUSAL]);
    memberships = [{ id: TEST_OWNER, role: 'admin' }];
    expect((await copy([alpha.id])).body).toEqual({ error: REFUSAL });
    memberships = [{ id: TEST_OWNER, role: 'member' }, { id: TEST_STRANGER, role: 'admin' }];
    expect((await copy([alpha.id])).status).toBe(403);
    memberships = [{ id: TEST_OWNER, role: 'admin' }, { id: TEST_STRANGER, role: 'admin' }];
    expect((await copy([alpha.id], TEST_STRANGER, MEMBER)).body).toEqual({ error: 'Only an admin of the organization can change skills.' });
    t.deps.organizations = (user) => copyOrganizations({ userMemberships: () => Promise.reject(new Error(`private ${user}`)) }, user);
    expect((await copy([alpha.id])).body).toEqual({ error: 'Metro could not verify organization admin memberships. Try again.' });
    expect(await list(TEST_STRANGER)).toEqual([]);
  });

  test('the input is checked strictly', async () => {
    const alpha = await create('alpha');
    const cases: [unknown, unknown, string][] = [
      [TEST_OWNER, [alpha.id], 'Choose another organization for the copy.'],
      [`  ${TEST_OWNER}  `, [alpha.id], 'Choose another organization for the copy.'],
      ['stage-labs', [alpha.id], 'organization must be an organization id'],
      [null, [alpha.id], 'organization must be an organization id'],
      [TEST_STRANGER, undefined, `skills must be a list of 1 to ${String(COPY_SKILLS_MAX)} skill ids.`],
      [TEST_STRANGER, [], `skills must be a list of 1 to ${String(COPY_SKILLS_MAX)} skill ids.`],
      [TEST_STRANGER, alpha.id, `skills must be a list of 1 to ${String(COPY_SKILLS_MAX)} skill ids.`],
      [TEST_STRANGER, [alpha.id, '../x'], `skills must be a list of 1 to ${String(COPY_SKILLS_MAX)} skill ids.`],
      [TEST_STRANGER, Array.from({ length: COPY_SKILLS_MAX + 1 }, () => newId()), `skills must be a list of 1 to ${String(COPY_SKILLS_MAX)} skill ids.`],
    ];
    for (const [organization, skills, error] of cases) {
      const res = await copy(skills, organization);
      expect([res.status, res.body.error]).toEqual([400, error]);
    }
    expect((await t.call('GET', '/api/skills/copy')).status).toBe(405);
    expect(await list(TEST_STRANGER)).toEqual([]);
  });

  test("the other organization's storage limit holds: a copy that would pass it is refused whole, and contents it already keeps do not count", async () => {
    const big = randomBytes(600 * 1024);
    const alpha = await create('alpha', [{ path: 'SKILL.md', text: manifest('alpha') }, { path: 'data.bin', base64: big.toString('base64') }]);
    const beta = await create('beta', [{ path: 'SKILL.md', text: manifest('beta') }, { path: 'data.bin', base64: randomBytes(600 * 1024).toString('base64') }]);
    const gamma = await create('gamma', [{ path: 'SKILL.md', text: manifest('gamma') }, { path: 'same.bin', base64: big.toString('base64') }]);
    t.deps.limits.usage = 1024 * 1024;

    const refused = await copy([alpha.id, beta.id]);
    expect(refused.status).toBe(413);
    expect(refused.body.error).toMatch(/^These skills need 1\.2 MB in the other organization, which has 1\.0 MB free of its 1\.0 MB\./);
    expect(await list(TEST_STRANGER)).toEqual([]);
    expect((await blobs(TEST_STRANGER)).size).toBe(0);

    expect(copied(await copy([alpha.id])).copied.map((row) => row.name)).toEqual(['alpha']);
    expect(copied(await copy([gamma.id])).copied.map((row) => row.name)).toEqual(['gamma']);
    expect((await copy([beta.id])).status).toBe(413);
    expect((await list(TEST_STRANGER)).map((row) => row.name)).toEqual(['alpha', 'gamma']);
    t.deps.limits.usage = SKILLS_USAGE_MAX;
    expect(copied(await copy([beta.id])).copied.map((row) => row.name)).toEqual(['beta']);
  });
});
