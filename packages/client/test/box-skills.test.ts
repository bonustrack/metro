import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { toBoxSkillSync } from '../src/api/box-skills.js';
import { fetchClaudeSkills, syncBoxSkills } from '../src/api/claude.js';
import { clearAccount } from '../src/auth/account.js';
import { installTestAccount } from './account-fixture.js';

afterEach(() => {
  clearAccount();
});

describe("the box's organization skill state", () => {
  test('an older box has none', () => {
    for (const old of [undefined, null, 'x', [], 3]) expect(toBoxSkillSync(old)).toBeNull();
  });

  test('reads the set, the loaded skills, the time, the problem and the move', () => {
    const sync = toBoxSkillSync({
      set: 'a'.repeat(64),
      skills: [{ name: 'write-as-less', revision: 3, files: [{ base64: 'secret' }] }, 'team-notes', { name: 'local', shadowed: true }, { revision: 2 }, '', 4],
      loadedAt: 1_790_000_000_000,
      problem: '',
      imported: { imported: [{ name: 'notes', as: 'notes-emma', id: 'x' }, { as: 'nameless' }], refused: [{ name: 'shell', reason: 'SKILL.md runs a shell line.' }, { name: 'quiet' }, {}], source: { id: 'src', status: 'error', problem: 'GitHub access was refused (403).' } },
    });
    expect(sync).toEqual({
      set: 'a'.repeat(64),
      skills: [{ name: 'write-as-less', revision: 3, shadowed: false }, { name: 'team-notes', revision: null, shadowed: false }, { name: 'local', revision: null, shadowed: true }],
      loadedAt: 1_790_000_000_000,
      problem: null,
      imported: { imported: [{ name: 'notes', as: 'notes-emma' }], refused: [{ name: 'shell', reason: 'SKILL.md runs a shell line.' }, { name: 'quiet', reason: 'The organization refused it.' }], source: { problem: 'GitHub access was refused (403).' } },
    });
    expect(JSON.stringify(sync)).not.toContain('secret');
  });

  test('a time may come as text, and nothing else counts as a time', () => {
    expect(toBoxSkillSync({ loadedAt: '2026-12-02T10:00:00.000Z' })?.loadedAt).toBe(Date.parse('2026-12-02T10:00:00.000Z'));
    for (const bad of ['soon', -1, 0, Number.NaN, true]) expect(toBoxSkillSync({ loadedAt: bad })?.loadedAt).toBeNull();
  });

  test('a GitHub source shows only when it was not moved', () => {
    const move = (source: unknown) => toBoxSkillSync({ imported: { imported: [], refused: [], source } })?.imported?.source;
    expect(move({ id: 'src', status: 'ok', problem: null })).toBeNull();
    expect(move(null)).toBeNull();
    expect(move(undefined)).toBeNull();
    expect(move({ status: 'error' })).toEqual({ problem: 'The organization could not sync it.' });
    expect(move({ status: 'error', problem: 'GitHub access was refused (401).' })).toEqual({ problem: 'GitHub access was refused (401).' });
  });

  test('a move answered as done with no detail reads as empty, anything else as not done', () => {
    expect(toBoxSkillSync({ imported: true })?.imported).toEqual({ imported: [], refused: [], source: null });
    expect(toBoxSkillSync({ imported: null })?.imported).toBeNull();
    expect(toBoxSkillSync({ imported: false })?.imported).toBeNull();
    expect(toBoxSkillSync({})).toEqual({ set: null, skills: [], loadedAt: null, problem: null, imported: null });
  });
});

describe('the box skills listing', () => {
  test('carries the organization state, and null for an older box', async () => {
    installTestAccount();
    const fetch = spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ skills: [{ id: 'user:metro', name: 'metro' }], org: { set: 'abc', skills: ['notes'], loadedAt: 5, problem: 'GitHub is down', imported: null } }))
      .mockResolvedValueOnce(Response.json({ skills: [{ id: 'user:mine', name: 'mine' }] }));
    try {
      const now = await fetchClaudeSkills();
      expect(now.org).toEqual({ set: 'abc', skills: [{ name: 'notes', revision: null, shadowed: false }], loadedAt: 5, problem: 'GitHub is down', imported: null });
      expect((await fetchClaudeSkills()).org).toBeNull();
    } finally {
      fetch.mockRestore();
    }
  });

  test('Sync now asks the box with a POST and no body', async () => {
    installTestAccount();
    const fetch = spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ ok: true }));
    try {
      await syncBoxSkills();
      expect(String(fetch.mock.calls[0]?.[0])).toEndWith('/api/claude/skills/sync');
      expect(fetch.mock.calls[0]?.[1]?.method).toBe('POST');
      expect(fetch.mock.calls[0]?.[1]?.body).toBeUndefined();
    } finally {
      fetch.mockRestore();
    }
  });
});
