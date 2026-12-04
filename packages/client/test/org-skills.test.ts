import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { clearAccount } from '../src/auth/account.js';
import { configurePlatform, memoryKeyValue } from '../src/platform.js';
import {
  copyOrgSkills,
  createOrgSkill,
  deleteOrgSkill,
  downloadSkillFile,
  fetchAgentSkills,
  fetchOrgSkill,
  fetchOrgSkills,
  fetchSkillRevision,
  isStaleSave,
  restoreSkillRevision,
  saveOrgSkill,
  setSkillAgents,
  toCopiedSkills,
  toSkillDetail,
  toSkillList,
  toSkillRevision,
  toSkillRow,
  uploadSkillBytes,
} from '../src/api/org-skills.js';
import { addSkillSource, changeOrgSkillSource, fetchSkillSources, removeSkillSource, sourceFileUrl, sourceUrl, syncSkillSource, toSkillSource } from '../src/api/org-skill-sources.js';
import { installTestAccount } from './account-fixture.js';

const API = 'https://api.metro.box/api';
const realFetch = globalThis.fetch;
const ID = 'aB3-_xYz9Qw';
const SHA = 'a'.repeat(64);

interface Seen {
  url: string;
  method: string | undefined;
  headers: Record<string, string>;
  body: unknown;
}

let calls: Seen[] = [];

function serve(body: unknown, status = 200, type = 'application/json'): void {
  calls = [];
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const raw = init?.body;
    calls.push({ url, method: init?.method, headers: { ...(init?.headers as Record<string, string>) }, body: typeof raw === 'string' ? JSON.parse(raw) : raw });
    const payload = typeof body === 'string' ? body : JSON.stringify(body);
    return Promise.resolve(new Response(payload, { status, headers: { 'content-type': type } }));
  }) as unknown as typeof fetch;
}

const ROW = { id: ID, name: 'write-as-less', description: 'Write like Less.', origin: 'page', source: null, revision: 3, size: 2048, updatedAt: 1_790_000_000_000, updatedBy: 'Less', agents: ['emma0000001', 4, ''] };
const FILE = { path: 'SKILL.md', size: 120, sha256: SHA, executable: false, type: 'text/markdown', text: '---\nname: write-as-less\n---\n' };

beforeAll(() => {
  configurePlatform({ kv: memoryKeyValue() });
  installTestAccount();
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

afterAll(() => {
  clearAccount();
});

describe('reading organization skills', () => {
  test('a skill row keeps what it can and never trusts a shape', () => {
    expect(toSkillRow(ROW)).toEqual({ ...ROW, origin: 'page', agents: ['emma0000001'] });
    expect(toSkillRow({ id: ID, name: 'x', origin: 'svn', revision: 0, size: -4, updatedAt: 'yesterday', agents: 'emma' })).toEqual({
      id: ID, name: 'x', description: '', origin: 'page', source: null, revision: 1, size: 0, updatedAt: null, updatedBy: null, agents: [],
    });
    for (const bad of [null, [], 'x', { id: ID }, { name: 'x' }, { id: '', name: 'x' }, { id: ID, name: 7 }]) expect(toSkillRow(bad)).toBeNull();
    expect(toSkillRow({ ...ROW, origin: 'github', source: 'src00000001' })).toMatchObject({ origin: 'github', source: 'src00000001' });
  });

  test('the list drops bad rows and reads the usage only when it has a limit', () => {
    const list = toSkillList({ skills: [ROW, { id: 3 }, null], usage: { used: 12_582_912, limit: 1_073_741_824 } });
    expect(list.skills.map((s) => s.id)).toEqual([ID]);
    expect(list.usage).toEqual({ used: 12_582_912, limit: 1_073_741_824 });
    expect(toSkillList({ skills: [], usage: { used: 5 } }).usage).toBeNull();
    expect(toSkillList({ skills: [], usage: { used: 'a', limit: 10 } }).usage).toEqual({ used: 0, limit: 10 });
    expect(() => toSkillList({ usage: {} })).toThrow('unexpected');
    expect(() => toSkillList(null)).toThrow('unexpected');
  });

  test('one skill reads its files and revisions, dropping what is malformed', () => {
    const detail = toSkillDetail({
      skill: ROW,
      files: [FILE, { path: 'run.sh', size: 9, sha256: SHA, executable: true, type: 'text/x-sh', text: 5 }, { path: '', sha256: SHA }, { path: 'x' }],
      revisions: [{ revision: 3, createdAt: 1_790_000_000_000, createdBy: 'Less', size: 2048 }, { revision: 0 }, { revision: 1.5 }, { revision: 2 }],
    });
    expect(detail.files).toEqual([FILE, { path: 'run.sh', size: 9, sha256: SHA, executable: true, type: 'text/x-sh', text: null }]);
    expect(detail.revisions).toEqual([{ revision: 3, createdAt: 1_790_000_000_000, createdBy: 'Less', size: 2048 }, { revision: 2, createdAt: null, createdBy: null, size: 0 }]);
    expect(toSkillDetail({ skill: ROW }).files).toEqual([]);
    expect(() => toSkillDetail({ files: [FILE] })).toThrow('unexpected');
  });

  test('an old revision needs its number', () => {
    expect(toSkillRevision({ revision: 2, createdAt: 5, createdBy: 'Ana', files: [FILE] })).toEqual({ revision: 2, createdAt: 5, createdBy: 'Ana', files: [FILE] });
    expect(() => toSkillRevision({ files: [] })).toThrow('unexpected');
  });
});

describe('the organization skills client', () => {
  test('lists, opens, reads a revision and an agent skills', async () => {
    serve({ skills: [ROW], usage: { used: 1, limit: 2 } });
    expect((await fetchOrgSkills()).skills).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: `${API}/skills`, method: 'GET' });
    serve({ skill: ROW, files: [FILE], revisions: [] });
    expect((await fetchOrgSkill(ID)).files).toEqual([FILE]);
    expect(calls[0]?.url).toBe(`${API}/skills/${ID}`);
    serve({ revision: 2, files: [] });
    expect((await fetchSkillRevision(ID, 2)).revision).toBe(2);
    expect(calls[0]?.url).toBe(`${API}/skills/${ID}/revisions/2`);
    serve({ skills: [ROW, { bad: true }] });
    expect(await fetchAgentSkills('emma0000001')).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${API}/agents/emma0000001/skills`);
    serve({});
    await expect(fetchAgentSkills('emma0000001')).rejects.toThrow('unexpected');
  });

  test('downloads a file as bytes with its path encoded per folder', async () => {
    serve('binary', 200, 'application/pdf');
    const blob = await downloadSkillFile(ID, 'docs/a b#1.pdf', 4);
    expect(await blob.text()).toBe('binary');
    expect(calls[0]?.url).toBe(`${API}/skills/${ID}/files/docs/a%20b%231.pdf?revision=4`);
    expect(calls[0]?.headers.authorization).toStartWith('Bearer ');
    serve('x', 200, 'text/plain');
    await downloadSkillFile(ID, 'SKILL.md');
    expect(calls[0]?.url).toBe(`${API}/skills/${ID}/files/SKILL.md`);
    serve({ error: 'not found' }, 404);
    await expect(downloadSkillFile(ID, 'gone.txt')).rejects.toThrow('not found');
  });

  test('creates and saves with files as text, base64 or keep', async () => {
    serve({ skill: ROW });
    await createOrgSkill('write-as-less');
    expect(calls[0]).toMatchObject({ url: `${API}/skills`, method: 'POST', body: { name: 'write-as-less' } });
    const files = [{ path: 'SKILL.md', text: 'x' }, { path: 'logo.png', base64: 'AAAA' }, { path: 'run.sh', keep: SHA, executable: true }];
    serve({ skill: ROW });
    await createOrgSkill('write-as-less', files);
    expect(calls[0]?.body).toEqual({ name: 'write-as-less', files });
    serve({ skill: { ...ROW, revision: 4 } });
    expect((await saveOrgSkill(ID, 3, files)).revision).toBe(4);
    expect(calls[0]).toMatchObject({ url: `${API}/skills/${ID}`, method: 'PUT', body: { revision: 3, files } });
    serve({ skill: {} });
    await expect(saveOrgSkill(ID, 3, files)).rejects.toThrow('unexpected');
  });

  test('a stale revision is a 409 the page can tell apart', async () => {
    serve({ error: 'someone saved first' }, 409);
    const failed = await saveOrgSkill(ID, 2, []).catch((err: unknown) => err);
    expect(isStaleSave(failed)).toBe(true);
    expect(isStaleSave(new Error('x'))).toBe(false);
    serve({ error: 'bad front matter' }, 400);
    const refused = await saveOrgSkill(ID, 2, []).catch((err: unknown) => err);
    expect(isStaleSave(refused)).toBe(false);
    expect((refused as Error).message).toBe('bad front matter');
  });

  test('uploads raw bytes and reads back their sha256', async () => {
    serve({ sha256: SHA, size: 3 });
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    expect(await uploadSkillBytes(ID, bytes)).toEqual({ sha256: SHA, size: 3 });
    expect(calls[0]).toMatchObject({ url: `${API}/skills/${ID}/uploads`, method: 'PUT', headers: { 'content-type': 'application/octet-stream' } });
    expect(calls[0]?.body).toBe(bytes);
    serve({ size: 3 });
    await expect(uploadSkillBytes(ID, bytes)).rejects.toThrow('unexpected');
  });

  test('restores, deletes and sets the agents', async () => {
    serve({ skill: ROW });
    await restoreSkillRevision(ID, 2);
    expect(calls[0]).toMatchObject({ url: `${API}/skills/${ID}/restore`, method: 'POST', body: { revision: 2 } });
    serve({ ok: true });
    await deleteOrgSkill(ID);
    expect(calls[0]).toMatchObject({ url: `${API}/skills/${ID}`, method: 'DELETE' });
    serve({ agents: ['a', 3] });
    expect(await setSkillAgents(ID, ['a'])).toEqual(['a']);
    expect(calls[0]).toMatchObject({ url: `${API}/skills/${ID}/agents`, method: 'PUT', body: { agents: ['a'] } });
    serve({});
    await expect(setSkillAgents(ID, [])).rejects.toThrow('unexpected');
  });
});

describe('copying skills to another organization', () => {
  const TARGET = 'org_01TARGET0000000000';

  test('the answer keeps what was copied and what was skipped, and must name the organization asked for', () => {
    const body = {
      organization: TARGET,
      copied: [{ id: ID, name: 'write-as-less', copy: 'copy0000001' }, { id: ID, name: 'x', copy: '' }, null],
      skipped: [{ id: 'gone0000001', name: null, reason: 'This skill is no longer in this organization.' }, { id: 'aB3-_xYz9Qx', name: 'report', reason: 'The other organization already has a skill with this name.' }, { id: 'x' }],
    };
    expect(toCopiedSkills(body, TARGET)).toEqual({
      organization: TARGET,
      copied: [{ id: ID, name: 'write-as-less', copy: 'copy0000001' }],
      skipped: [
        { id: 'gone0000001', name: null, reason: 'This skill is no longer in this organization.' },
        { id: 'aB3-_xYz9Qx', name: 'report', reason: 'The other organization already has a skill with this name.' },
      ],
    });
    expect(() => toCopiedSkills({ ...body, organization: 'org_01OTHER00000000000' }, TARGET)).toThrow('unexpected');
    expect(() => toCopiedSkills({ organization: TARGET, copied: [] }, TARGET)).toThrow('unexpected');
  });

  test('sends the skill ids and the organization, and passes a refusal on', async () => {
    serve({ organization: TARGET, copied: [{ id: ID, name: 'write-as-less', copy: 'copy0000001' }], skipped: [] });
    expect((await copyOrgSkills(TARGET, [ID])).copied).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: `${API}/skills/copy`, method: 'POST', body: { organization: TARGET, skills: [ID] } });
    serve({ error: 'Copying skills needs active admin membership in both organizations.' }, 403);
    await expect(copyOrgSkills(TARGET, [ID])).rejects.toThrow('Copying skills needs active admin membership in both organizations.');
  });
});

describe('the GitHub sources of the organization skills', () => {
  const SOURCE = { id: 'src00000001', repository: 'stage-labs/skills', ref: 'main', folder: 'skills', commit: 'c'.repeat(40), status: 'ok', problem: null, syncedAt: 1_790_000_000_000, skills: 4, token: 'github_pat_x' };

  test('a source never carries a token and reads safe defaults', () => {
    const source = toSkillSource(SOURCE);
    expect(source).toEqual({ id: 'src00000001', repository: 'stage-labs/skills', ref: 'main', folder: 'skills', commit: 'c'.repeat(40), status: 'ok', problem: null, syncedAt: 1_790_000_000_000, skills: 4 });
    expect(toSkillSource({ id: 'x', repository: 'a/b', status: 'broken', skills: -1, syncedAt: 0 })).toMatchObject({ status: 'pending', skills: 0, syncedAt: null, commit: null, ref: '', folder: '' });
    for (const bad of [null, { id: 'x' }, { repository: 'a/b' }, { id: '', repository: 'a/b' }]) expect(toSkillSource(bad)).toBeNull();
  });

  test('lists, adds, changes, syncs and removes', async () => {
    serve({ sources: [SOURCE, { id: 1 }] });
    expect(await fetchSkillSources()).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${API}/skill-sources`);
    serve({ source: SOURCE });
    await addSkillSource({ repository: ' stage-labs/skills ', ref: 'main ', folder: ' skills', token: ' github_pat_x ' });
    expect(calls[0]).toMatchObject({ method: 'POST', body: { repository: 'stage-labs/skills', ref: 'main', folder: 'skills', token: 'github_pat_x' } });
    serve({ source: SOURCE });
    await changeOrgSkillSource('src00000001', { ref: ' dev ', folder: '', token: '  ' });
    expect(calls[0]).toMatchObject({ url: `${API}/skill-sources/src00000001`, method: 'PUT', body: { ref: 'dev', folder: '' } });
    serve({ source: SOURCE });
    await syncSkillSource('src00000001');
    expect(calls[0]).toMatchObject({ url: `${API}/skill-sources/src00000001/sync`, method: 'POST' });
    serve({ ok: true });
    await removeSkillSource('src00000001');
    expect(calls[0]).toMatchObject({ url: `${API}/skill-sources/src00000001`, method: 'DELETE' });
    serve({});
    await expect(fetchSkillSources()).rejects.toThrow('unexpected');
    serve({ source: null });
    await expect(syncSkillSource('src00000001')).rejects.toThrow('unexpected');
  });

  test('links a GitHub skill file at the synced commit, else at the ref, and refuses a strange repository', () => {
    const source = toSkillSource(SOURCE);
    if (source === null) throw new Error('no source');
    expect(sourceFileUrl(source, 'write-as-less')).toBe(`https://github.com/stage-labs/skills/blob/${'c'.repeat(40)}/skills/write-as-less/SKILL.md`);
    expect(sourceFileUrl({ ...source, commit: null, folder: '' }, 'x', 'scripts/run me.sh')).toBe('https://github.com/stage-labs/skills/blob/main/x/scripts/run%20me.sh');
    expect(sourceFileUrl({ ...source, commit: null, ref: '' }, 'x')).toBe('https://github.com/stage-labs/skills');
    expect(sourceFileUrl({ ...source, repository: 'evil.com/../x' }, 'x')).toBeNull();
    expect(sourceUrl(source)).toBe('https://github.com/stage-labs/skills');
    expect(sourceUrl({ repository: 'javascript:alert(1)' })).toBeNull();
  });
});
