import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { clearAccount } from '../src/auth/account.js';
import { configurePlatform, memoryKeyValue } from '../src/platform.js';
import type { SkillDetail, SkillFile } from '../src/api/org-skills.js';
import { applyOrgSkills, packedSkillOf, refusedWords, sameFiles, skillBytes, splitInline } from '../src/export/org-skills.js';
import { openMetroFile, packFile, parsePayload, type PackedSkill, type Payload } from '../src/export/pack.js';
import { applyPayload, gatherPayload } from '../src/export/transfer.js';
import { installTestAccount } from './account-fixture.js';

const API = 'https://api.metro.box/api';
const AGENT = 'emma0000001';
const SKILL = 'skil0000001';
const realFetch = globalThis.fetch;
const MANIFEST = '---\nname: notes\ndescription: Take notes.\n---\nBody\n';
const SCRIPT = '#!/bin/sh\necho hi\n';
const PNG = new Uint8Array([137, 80, 78, 71, 0, 1, 2, 255]);

const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');

interface Seen {
  method: string;
  url: string;
  body: unknown;
}

type Reply = Response | ((seen: Seen) => Response);

let calls: Seen[] = [];

function route(routes: Record<string, Reply>): void {
  calls = [];
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const raw = init?.body;
    const seen = { method: init?.method ?? 'GET', url, body: typeof raw === 'string' ? JSON.parse(raw) : raw };
    calls.push(seen);
    const reply = routes[`${seen.method} ${url.replace(API, '')}`];
    if (reply === undefined) return Promise.resolve(Response.json({ error: `no route ${seen.method} ${url}` }, { status: 500 }));
    return Promise.resolve(typeof reply === 'function' ? reply(seen) : reply.clone());
  }) as unknown as typeof fetch;
}

const file = (path: string, body: Uint8Array | string, extra: Partial<SkillFile> = {}): SkillFile => ({
  path, size: body.length, sha256: sha(body), executable: false, type: 'text/plain', text: typeof body === 'string' ? body : null, ...extra,
});

const row = (agents: string[], name = 'notes', id = SKILL): Record<string, unknown> => ({ id, name, description: 'Take notes.', origin: 'page', source: null, revision: 2, size: 10, updatedAt: 1, updatedBy: null, agents });

const STORED = [file('SKILL.md', MANIFEST), file('scripts/run.sh', SCRIPT, { executable: true }), file('logo.png', PNG)];

const PACKED: PackedSkill = {
  place: 'Organization',
  name: 'notes',
  text: MANIFEST,
  files: [{ path: 'logo.png', base64: b64(PNG) }, { path: 'scripts/run.sh', executable: true, text: SCRIPT }],
};

const sections = (...names: Array<'skills' | 'memory'>): Set<'skills' | 'memory'> => new Set(names);

beforeAll(() => {
  configurePlatform({ kv: memoryKeyValue() });
});

afterEach(() => {
  globalThis.fetch = realFetch;
  clearAccount();
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

describe('a .metro file carries every file of a skill', () => {
  test('files travel as text or base64 and an older file without them still reads', async () => {
    const payload: Payload = { version: 1, exportedAt: 'now', agent: { id: 'a', name: 'Emma' }, skills: [PACKED, { place: 'This machine', name: 'old', text: 'body' }] };
    const opened = await openMetroFile(JSON.stringify(await packFile(payload, 'correct horse battery')), 'correct horse battery');
    expect(opened.skills).toEqual(payload.skills);
    expect(parsePayload({ version: 1, skills: [{ place: 'This machine', name: 'old', text: 'body' }] }).skills).toEqual([{ place: 'This machine', name: 'old', text: 'body' }]);
  });

  test('a file with neither text nor base64, or no path, is refused', () => {
    expect(() => parsePayload({ version: 1, skills: [{ name: 'x', text: '', files: [{ path: 'a' }] }] })).toThrow('skill metro cannot read');
    expect(() => parsePayload({ version: 1, skills: [{ name: 'x', text: '', files: [{ text: 'a' }] }] })).toThrow('skill metro cannot read');
  });
});

describe('export from the organization', () => {
  test('SKILL.md becomes the text, text files stay text and the rest is downloaded', async () => {
    const asked: string[] = [];
    const detail: SkillDetail = { skill: { ...(row([AGENT]) as unknown as SkillDetail['skill']) }, files: [...STORED, file('bom.txt', '﻿hi', { text: 'hi' })], revisions: [] };
    const download = (path: string): Promise<Blob> => {
      asked.push(path);
      return Promise.resolve(new Blob([path === 'logo.png' ? PNG : new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69])]));
    };
    const packed = await packedSkillOf(detail, download);
    expect(packed).toEqual({ ...PACKED, files: [{ path: 'scripts/run.sh', executable: true, text: SCRIPT }, { path: 'logo.png', base64: b64(PNG) }, { path: 'bom.txt', base64: b64(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69])) }] });
    expect(asked).toEqual(['logo.png', 'bom.txt']);
  });

  test("the payload holds the agent's organization skills, not the box's", async () => {
    installTestAccount();
    route({
      [`GET /agents/${AGENT}/skills`]: Response.json({ skills: [row([AGENT])] }),
      [`GET /skills/${SKILL}`]: Response.json({ skill: row([AGENT]), files: STORED, revisions: [] }),
      [`GET /skills/${SKILL}/files/logo.png?revision=2`]: new Response(PNG),
    });
    const gathered = await gatherPayload({ id: 'local', name: 'Emma' }, sections('skills'), 'now', { kind: 'org', agent: AGENT, admin: false });
    expect(gathered.payload.skills).toEqual([{ ...PACKED, files: [{ path: 'scripts/run.sh', executable: true, text: SCRIPT }, { path: 'logo.png', base64: b64(PNG) }] }]);
    expect(calls.every((call) => call.url.startsWith(API))).toBe(true);
  });
});

describe('import into the organization', () => {
  test('the files read back to the same bytes and compare by path, content and mode', async () => {
    const files = await skillBytes(PACKED);
    expect(files.map((one) => [one.path, one.sha256, one.executable])).toEqual([
      ['SKILL.md', sha(MANIFEST), false], ['logo.png', sha(PNG), false], ['scripts/run.sh', sha(SCRIPT), true],
    ]);
    expect(sameFiles(STORED, files)).toBe(true);
    expect(sameFiles(STORED.slice(0, 2), files)).toBe(false);
    expect(sameFiles(STORED.map((one) => ({ ...one, executable: false })), files)).toBe(false);
  });

  test('a large file waits for an upload, SKILL.md always goes first', async () => {
    const big = { path: 'big.bin', bytes: new Uint8Array(2 * 1024 * 1024), text: null, executable: false, sha256: 'x' };
    const small = { path: 'a.txt', bytes: new Uint8Array(10), text: 'a', executable: false, sha256: 'y' };
    const manifest = { ...small, path: 'SKILL.md' };
    const split = splitInline([manifest, big, small]);
    expect(split.now.map((one) => one.path)).toEqual(['SKILL.md', 'a.txt']);
    expect(split.later.map((one) => one.path)).toEqual(['big.bin']);
  });

  test('a new skill is created with its files, then given to this agent', async () => {
    installTestAccount();
    route({
      'GET /skills': Response.json({ skills: [] }),
      'POST /skills': Response.json({ skill: row(['lisa0000001']) }),
      [`PUT /skills/${SKILL}/agents`]: Response.json({ agents: ['lisa0000001', AGENT] }),
    });
    expect(await applyOrgSkills(AGENT, [PACKED], true)).toEqual({ written: 1, skipped: 0, refused: [] });
    expect(calls.map((call) => `${call.method} ${call.url.replace(API, '')}`)).toEqual(['GET /skills', 'POST /skills', `PUT /skills/${SKILL}/agents`]);
    expect(calls[1]?.body).toEqual({ name: 'notes', files: [{ path: 'SKILL.md', text: MANIFEST }, { path: 'logo.png', base64: b64(PNG) }, { path: 'scripts/run.sh', executable: true, text: SCRIPT }] });
    expect(calls[2]?.body).toEqual({ agents: ['lisa0000001', AGENT] });
  });

  test('a name the organization has with the same files is given, not copied', async () => {
    installTestAccount();
    route({
      'GET /skills': Response.json({ skills: [row(['lisa0000001'])] }),
      [`GET /skills/${SKILL}`]: Response.json({ skill: row(['lisa0000001']), files: STORED, revisions: [] }),
      [`PUT /skills/${SKILL}/agents`]: Response.json({ agents: ['lisa0000001', AGENT] }),
    });
    expect(await applyOrgSkills(AGENT, [PACKED], true)).toEqual({ written: 1, skipped: 0, refused: [] });
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  test('a skill the agent already has is left alone, one with other files is refused', async () => {
    installTestAccount();
    route({
      'GET /skills': Response.json({ skills: [row([AGENT]), row([], 'other', 'skil0000002')] }),
      [`GET /skills/${SKILL}`]: Response.json({ skill: row([AGENT]), files: STORED, revisions: [] }),
      'GET /skills/skil0000002': Response.json({ skill: row([], 'other', 'skil0000002'), files: [file('SKILL.md', 'else')], revisions: [] }),
    });
    const landed = await applyOrgSkills(AGENT, [PACKED, { place: 'This machine', name: 'other', text: 'mine' }], true);
    expect(landed).toEqual({ written: 0, skipped: 1, refused: [{ name: 'other', reason: 'The organization already has a skill named other with other files.' }] });
    expect(calls.filter((call) => call.method !== 'GET')).toEqual([]);
  });

  test('a refusal names the skill and the reason, and the rest still lands', async () => {
    installTestAccount();
    let made = 0;
    route({
      'GET /skills': Response.json({ skills: [] }),
      'POST /skills': (seen) => {
        made += 1;
        const name = (seen.body as { name: string }).name;
        return name === 'shell' ? Response.json({ error: 'SKILL.md may not run a shell line.' }, { status: 400 }) : Response.json({ skill: row([], name) });
      },
      [`PUT /skills/${SKILL}/agents`]: Response.json({ agents: [AGENT] }),
    });
    const landed = await applyOrgSkills(AGENT, [{ place: '', name: 'shell', text: '!`ls`' }, PACKED], true);
    expect(made).toBe(2);
    expect(landed).toEqual({ written: 1, skipped: 0, refused: [{ name: 'shell', reason: 'SKILL.md may not run a shell line.' }] });
    expect(refusedWords(landed.refused)).toBe('Skills not imported: shell (SKILL.md may not run a shell line).');
  });

  test('a large file is uploaded, then the skill saved again keeping every file', async () => {
    installTestAccount();
    const big = new Uint8Array(1024 * 1024 + 1).fill(7);
    route({
      'GET /skills': Response.json({ skills: [] }),
      'POST /skills': Response.json({ skill: row([]) }),
      [`PUT /skills/${SKILL}/uploads`]: Response.json({ sha256: sha(big), size: big.length }),
      [`PUT /skills/${SKILL}`]: Response.json({ skill: { ...row([]), revision: 3 } }),
      [`PUT /skills/${SKILL}/agents`]: Response.json({ agents: [AGENT] }),
    });
    const landed = await applyOrgSkills(AGENT, [{ place: '', name: 'notes', text: MANIFEST, files: [{ path: 'big.bin', base64: b64(big) }] }], true);
    expect(landed.written).toBe(1);
    expect(calls.map((call) => `${call.method} ${call.url.replace(API, '')}`)).toEqual(['GET /skills', 'POST /skills', `PUT /skills/${SKILL}/uploads`, `PUT /skills/${SKILL}`, `PUT /skills/${SKILL}/agents`]);
    expect(calls[1]?.body).toEqual({ name: 'notes', files: [{ path: 'SKILL.md', text: MANIFEST }] });
    expect(calls[3]?.body).toEqual({ revision: 2, files: [{ path: 'SKILL.md', keep: sha(MANIFEST) }, { path: 'big.bin', keep: sha(big) }] });
  });

  test('a member imports no skill and nothing is asked', async () => {
    installTestAccount({ role: 'member' });
    route({});
    const landed = await applyOrgSkills(AGENT, [PACKED], false);
    expect(landed.refused).toEqual([{ name: 'notes', reason: 'Only an admin of the organization can import skills.' }]);
    expect(calls).toEqual([]);
  });

  test('a failure that is not a refusal stops the import', async () => {
    installTestAccount();
    route({ 'GET /skills': Response.json({ skills: [] }), 'POST /skills': Response.json({ error: 'down' }, { status: 503 }) });
    await expect(applyOrgSkills(AGENT, [PACKED], true)).rejects.toThrow('down');
  });

  test('applyPayload sends skills to the organization and reports what was refused', async () => {
    installTestAccount();
    route({ 'GET /skills': Response.json({ skills: [] }), 'POST /skills': Response.json({ error: 'A skill named notes already exists.' }, { status: 409 }) });
    const payload: Payload = { version: 1, exportedAt: 'now', agent: { id: 'a', name: 'Emma' }, skills: [PACKED] };
    const applied = await applyPayload(payload, sections('skills'), 'overwrite', { id: 'local', name: 'Emma' }, { kind: 'org', agent: AGENT, admin: true });
    expect(applied).toMatchObject({ skills: 0, skipped: 0, refused: [{ name: 'notes', reason: 'A skill named notes already exists.' }] });
    expect(calls.every((call) => call.url.startsWith(API))).toBe(true);
    expect(refusedWords([])).toBeNull();
  });
});
