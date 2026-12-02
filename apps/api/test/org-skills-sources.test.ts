import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { claimDueSources } from '../src/db/skill-sources.ts';
import { sweepSkillBlobs, syncDueSources, UPLOAD_KEEP_MS } from '../src/skills/loop.ts';
import { SYNC_EVERY_MS } from '../src/skills/sync.ts';
import { PGLITE_START_MS, PGLITE_STEP_MS } from './pglite-db.ts';
import { AGENT, COMMIT, field, manifest, MEMBER, sha256, startSkills, TOKEN, type SkillsTest } from './org-skills-fixture.ts';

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

interface Source { id: string; status: string; problem: string | null; commit: string | null; skills: number; syncedAt: number | null; ref: string; folder: string }
interface Row { id: string; name: string; origin: string; source: string | null; revision: number; updatedBy: string | null }

const SOURCE = { repository: 'example/skills', ref: 'main', folder: 'skills', token: TOKEN };

async function addSource(): Promise<Source> {
  const res = await t.call('POST', '/api/skill-sources', SOURCE);
  expect(res.status).toBe(200);
  return field<Source>(res.body, 'source');
}

const skills = async (): Promise<Row[]> => field<Row[]>((await t.call('GET', '/api/skills')).body, 'skills');
const blobCount = async (): Promise<number> => Number((await t.held.client.query<{ n: number }>('SELECT count(*)::int AS n FROM skill_blobs')).rows[0]?.n);
const revisionNumbers = async (skill: string): Promise<number[]> => (await t.held.client.query<{ revision: number }>('SELECT revision FROM skill_revisions WHERE skill = $1 ORDER BY revision', [skill])).rows.map((row) => row.revision);
const syncNow = async (id: string): Promise<Source> => field<Source>((await t.call('POST', `/api/skill-sources/${id}/sync`)).body, 'source');

describe('a GitHub source', () => {
  test('adding one syncs it at once: one skill per folder, from GitHub, never answering or storing the token in the clear', async () => {
    const res = await t.call('POST', '/api/skill-sources', SOURCE);
    const source = field<Source>(res.body, 'source');
    expect(source).toMatchObject({ repository: 'example/skills', ref: 'main', folder: 'skills', commit: COMMIT, status: 'ok', problem: null, skills: 1, syncedAt: t.clock.now });
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
    expect(JSON.stringify((await t.call('GET', '/api/skill-sources', undefined, MEMBER)).body)).not.toContain(TOKEN);
    expect(JSON.stringify((await t.held.client.query('SELECT * FROM skill_sources')).rows)).not.toContain(TOKEN);
    const [skill] = await skills();
    expect(skill).toMatchObject({ name: 'report', origin: 'github', source: source.id, revision: 1, updatedBy: null });
    const files = field<{ path: string; executable: boolean }[]>((await t.call('GET', `/api/skills/${skill?.id ?? ''}`)).body, 'files');
    expect(files.map((file) => [file.path, file.executable])).toEqual([['SKILL.md', false], ['scripts/run.sh', true]]);
    expect(t.github.urls.every((url) => url.startsWith('https://api.github.com/repos/example/skills'))).toBe(true);
  });

  test('a skill from GitHub is read only on the page, but can be given to agents', async () => {
    await addSource();
    const [skill] = await skills();
    const id = skill?.id ?? '';
    for (const [method, path, body] of [['PUT', `/api/skills/${id}`, { revision: 1, files: [] }], ['POST', `/api/skills/${id}/restore`, { revision: 1 }], ['PUT', `/api/skills/${id}/uploads`, {}], ['DELETE', `/api/skills/${id}`, undefined]] as const) {
      const res = await t.call(method, path, body);
      expect([res.status, res.body.error]).toEqual([409, 'This skill comes from a GitHub source. Change it in its repository, then sync the source.']);
    }
    expect((await t.call('PUT', `/api/skills/${id}/agents`, { agents: [AGENT] })).body).toEqual({ agents: [AGENT] });
  });

  test('a sync makes a new revision only for what changed, keeps no history, reuses unchanged contents and deletes removed folders', async () => {
    const source = await addSource();
    t.github.files.set('notes/SKILL.md', Buffer.from(manifest('notes')));
    t.github.commit = 'd'.repeat(40);
    await syncNow(source.id);
    expect((await skills()).map((row) => [row.name, row.revision])).toEqual([['notes', 1], ['report', 1]]);
    const before = await blobCount();
    t.github.files.set('report/SKILL.md', Buffer.from(manifest('report', 'Changed.')));
    t.github.commit = 'a'.repeat(40);
    await syncNow(source.id);
    expect((await skills()).map((row) => [row.name, row.revision])).toEqual([['notes', 1], ['report', 2]]);
    expect(await blobCount()).toBe(before);
    const report = (await skills()).find((row) => row.name === 'report')?.id ?? '';
    expect(await revisionNumbers(report)).toEqual([2]);
    expect((await t.call('GET', `/api/skills/${report}/files/scripts/run.sh`)).status).toBe(200);
    expect((await t.call('GET', `/api/skills/${report}/revisions/1`)).status).toBe(404);
    t.github.files.delete('notes/SKILL.md');
    t.github.commit = 'b'.repeat(40);
    const synced = await syncNow(source.id);
    expect((await skills()).map((row) => row.name)).toEqual(['report']);
    expect(synced).toMatchObject({ skills: 1, commit: 'b'.repeat(40), status: 'ok' });
    expect(await blobCount()).toBe(before - 1);
  });

  test('a changed GitHub skill fits the organization limit without its old contents, and a refused one keeps the old revision', async () => {
    const source = await addSource();
    const [skill] = await skills();
    const id = skill?.id ?? '';
    const used = field<{ used: number }>((await t.call('GET', '/api/skills')).body, 'usage').used;
    const old = Buffer.byteLength(manifest('report'));
    t.deps.limits = { usage: used - old + Buffer.byteLength(manifest('report', 'Changed.')) };
    t.github.files.set('report/SKILL.md', Buffer.from(manifest('report', 'Changed.')));
    t.github.commit = 'a'.repeat(40);
    expect(await syncNow(source.id)).toMatchObject({ status: 'ok', problem: null });
    expect(await revisionNumbers(id)).toEqual([2]);
    t.deps.limits = { usage: 1 };
    t.github.files.set('report/SKILL.md', Buffer.from(manifest('report', 'Much longer this time, so it does not fit.')));
    t.github.commit = 'b'.repeat(40);
    const refused = await syncNow(source.id);
    expect(refused.problem).toContain('report (');
    expect(await revisionNumbers(id)).toEqual([2]);
    expect((await t.call('GET', `/api/skills/${id}/files/SKILL.md`)).status).toBe(200);
  });

  test('a skill that fails the check, or whose name is taken, is skipped and named in the problem while the others sync', async () => {
    await t.call('POST', '/api/skills', { name: 'taken' });
    t.github.files.set('broken/SKILL.md', Buffer.from('---\nname: broken\ndescription: x\nhooks: {}\n---\n'));
    t.github.files.set('taken/SKILL.md', Buffer.from(manifest('taken')));
    t.github.files.set('metro/SKILL.md', Buffer.from(manifest('metro')));
    const source = await addSource();
    expect(source.status).toBe('ok');
    expect(source.problem).toContain('broken (A skill cannot carry hooks or shell settings.)');
    expect(source.problem).toContain('taken (another skill of the organization already has this name)');
    expect(source.problem).toContain("metro (The name metro belongs to one of Metro's own skills");
    expect((await skills()).map((row) => [row.name, row.origin])).toEqual([['report', 'github'], ['taken', 'page']]);
  });

  test('a GitHub refusal keeps the skills synced before and says why', async () => {
    const source = await addSource();
    t.github.status = 401;
    const failed = await syncNow(source.id);
    expect(failed).toMatchObject({ status: 'error', commit: COMMIT, skills: 1 });
    expect(failed.problem).toContain('GitHub access was refused');
    expect((await skills()).map((row) => row.name)).toEqual(['report']);
    t.github.status = 200;
    expect(await syncNow(source.id)).toMatchObject({ status: 'ok', problem: null });
  });

  test('a bad repository, ref, folder or token is a 400 and nothing is saved', async () => {
    for (const patch of [{ repository: 'https://evil.example/a/b' }, { ref: '../main' }, { folder: '/etc' }, { token: 'ghp_classic' }]) {
      expect((await t.call('POST', '/api/skill-sources', { ...SOURCE, ...patch })).status).toBe(400);
    }
    expect(field<Source[]>((await t.call('GET', '/api/skill-sources')).body, 'sources')).toEqual([]);
  });

  test('changing the folder syncs again from it, and removing the source removes its skills and their contents', async () => {
    const source = await addSource();
    t.github.files = new Map([['other/SKILL.md', Buffer.from(manifest('other'))]]);
    const moved = await t.call('PUT', `/api/skill-sources/${source.id}`, { folder: 'skills/v2' });
    expect(moved.status).toBe(200);
    expect(field<Source>(moved.body, 'source')).toMatchObject({ folder: 'skills/v2', status: 'error' });
    expect((await t.call('PUT', `/api/skill-sources/${source.id}`, { token: 'nope' })).status).toBe(400);
    expect(field<Source>((await t.call('PUT', `/api/skill-sources/${source.id}`, { folder: 'skills' })).body, 'source')).toMatchObject({ status: 'ok', skills: 1 });
    expect((await skills()).map((row) => row.name)).toEqual(['other']);
    expect((await t.call('DELETE', `/api/skill-sources/${source.id}`)).body).toEqual({ ok: true });
    expect(await skills()).toEqual([]);
    expect(await blobCount()).toBe(0);
    expect((await t.call('POST', `/api/skill-sources/${source.id}/sync`)).status).toBe(404);
  });
});

describe('the sync loop', () => {
  test('due sources are claimed once, synced, and come back ten minutes later', async () => {
    const source = await addSource();
    expect(await syncDueSources(t.deps)).toBe(0);
    t.clock.now += SYNC_EVERY_MS;
    const claimed = await claimDueSources(t.held.db, t.clock.now, 60_000, 5);
    expect(claimed.map((row) => row.id)).toEqual([source.id]);
    expect(await claimDueSources(t.held.db, t.clock.now, 60_000, 5)).toEqual([]);
    const busy = await t.call('POST', `/api/skill-sources/${source.id}/sync`);
    expect([busy.status, busy.body.error]).toEqual([409, 'This source is syncing already. Try again in a minute.']);
    t.clock.now += 60_000;
    t.github.files.set('report/SKILL.md', Buffer.from(manifest('report', 'From the loop.')));
    t.github.commit = 'a'.repeat(40);
    expect(await syncDueSources(t.deps)).toBe(1);
    expect((await skills())[0]?.revision).toBe(2);
    expect(await syncDueSources(t.deps)).toBe(0);
  });

  test('an upload no skill uses goes after an hour, contents a skill names stay', async () => {
    const skill = field<{ id: string }>((await t.call('POST', '/api/skills', { name: 'report' })).body, 'skill');
    const bytes = randomBytes(64);
    expect((await t.call('PUT', `/api/skills/${skill.id}/uploads`, undefined, undefined, undefined, bytes)).body).toEqual({ sha256: sha256(bytes), size: 64 });
    expect(await sweepSkillBlobs(t.deps)).toBe(0);
    t.clock.now += UPLOAD_KEEP_MS + 1;
    expect(await sweepSkillBlobs(t.deps)).toBe(1);
    expect(await blobCount()).toBe(1);
  });
});
