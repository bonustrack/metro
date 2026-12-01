import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { withSkillName } from '../src/skill-check.ts';
import { SKILL_FILE_MAX, SKILL_SET_FILE_MAX, skillGeneration, skillSetHash } from '../src/skill-source.ts';

const id = 'a'.repeat(64);
const file = (size: number): object => ({ path: 'report/SKILL.md', size, sha256: 'b'.repeat(64) });
const set = (extra: object): object => ({ id, source: null, createdAt: '2026-12-02T00:00:00.000Z', skills: [{ name: 'report', description: 'Report' }], files: [file(10)], release: `/var/lib/metro/skills/releases/${id}`, ...extra });

describe('organization skill sets', () => {
  test('the set hash is the SHA-256 of the sorted JSON rows, whatever order they come in', () => {
    const rows = [{ name: 'b', revision: 2, files: [{ path: 'z.sh', sha256: '1', executable: true }, { path: 'SKILL.md', sha256: '2', executable: false }] }, { name: 'a', revision: 1, files: [] }];
    const json = JSON.stringify([['a', 1, []], ['b', 2, [['SKILL.md', '2', false], ['z.sh', '1', true]]]]);
    expect(skillSetHash(rows)).toBe(createHash('sha256').update(json).digest('hex'));
    expect(skillSetHash([...rows].reverse())).toBe(skillSetHash(rows));
    expect(skillSetHash([])).toBe(createHash('sha256').update('[]').digest('hex'));
  });

  test('a set names its release and takes files up to 5 MiB, a GitHub generation stays at 512 KiB', () => {
    expect(skillGeneration(set({ files: [file(SKILL_SET_FILE_MAX)] })).release).toBe(`/var/lib/metro/skills/releases/${id}`);
    expect(() => skillGeneration(set({ files: [file(SKILL_SET_FILE_MAX + 1)] }))).toThrow();
    const { release: _release, ...github } = set({ source: { repository: 'a/b', ref: 'main', folder: '', repositoryId: 1, commit: 'c'.repeat(40) }, files: [file(SKILL_FILE_MAX + 1)] }) as Record<string, unknown>;
    expect(() => skillGeneration(github)).toThrow();
    for (const release of ['skills/releases/x', `/var/lib/metro/skills/releases/${'c'.repeat(64)}`, `/var/lib/metro/../releases/${id}`]) expect(() => skillGeneration(set({ release }))).toThrow();
    expect(skillGeneration(set({ replaces: ['report'] })).replaces).toEqual(['report']);
    expect(() => skillGeneration(set({ replaces: ['Not a name'] }))).toThrow();
    expect(() => skillGeneration(set({ source: { repository: 'a/b', ref: 'main', folder: '', repositoryId: 1, commit: 'c'.repeat(40) } }))).toThrow();
  });

  test('a renamed skill gets only its front matter name changed', () => {
    const text = '---\nname: report\ndescription: name: report here\n---\nname: report stays in the body\n';
    expect(withSkillName(text, 'report-box')).toBe('---\nname: report-box\ndescription: name: report here\n---\nname: report stays in the body\n');
  });
});
