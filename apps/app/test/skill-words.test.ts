import { describe, expect, test } from 'bun:test';
import type { Member } from '@metro-labs/client/api/organization';
import type { SkillRow } from '@metro-labs/client/api/org-skills';
import type { SkillSource } from '@metro-labs/client/api/org-skill-sources';
import { revisionLine, skillLine, skillNameProblem, sourceLine, sourceState, storageWords, usageWords, whoWords } from '../src/lib/skill-words.ts';

const NOW = Date.now();

const ROW: SkillRow = { id: 'aB3-_xYz9Qw', name: 'write-as-less', description: 'Write like Less.\nMore lines.', origin: 'page', source: null, revision: 2, size: 10, updatedAt: NOW - 2 * 3_600_000, updatedBy: 'user_1', agents: [] };
const MEMBERS: Member[] = [{ membershipId: 'om_1', userId: 'user_1', email: 'less@stage.box', name: 'Less', picture: null, role: 'admin' }];
const SOURCE: SkillSource = { id: 's', repository: 'stage-labs/skills', ref: 'main', folder: 'skills', commit: 'abcdef1234'.padEnd(40, '0'), status: 'ok', problem: null, syncedAt: NOW - 60_000 * 5, skills: 1 };

describe('skill words', () => {
  test('sizes read in plain units up to gigabytes, and the usage says what is left', () => {
    expect(storageWords(512)).toBe('512 B');
    expect(storageWords(1536)).toBe('1.5 KB');
    expect(storageWords(12 * 1024 * 1024)).toBe('12 MB');
    expect(storageWords(5 * 1024 * 1024)).toBe('5 MB');
    expect(usageWords({ used: 12 * 1024 * 1024, limit: 1024 ** 3 })).toBe('12 MB of 1 GB used');
  });

  test('a name follows the skill name rule and never takes one of Metro\'s own', () => {
    expect(skillNameProblem(' write-as-less ')).toBeNull();
    for (const bad of ['Write', 'a b', '-x', '', 'x'.repeat(65)]) expect(skillNameProblem(bad)).toContain('lowercase letters');
    expect(skillNameProblem('memory')).toBe("memory is one of Metro's own skills. Pick another name.");
  });

  test('a row says where it came from and the first line of its description', () => {
    expect(skillLine(ROW)).toBe('Write like Less.');
    expect(skillLine({ ...ROW, origin: 'github' })).toBe('From GitHub · Write like Less.');
    expect(skillLine({ ...ROW, origin: 'import', description: '' })).toBe('Moved from an agent');
    expect(skillLine({ ...ROW, description: '' })).toBe('No description yet');
  });

  test('who and when read as a member name and a relative time', () => {
    expect(whoWords('user_1', MEMBERS)).toBe('Less');
    expect(whoWords('less@stage.box', MEMBERS)).toBe('Less');
    expect(whoWords('someone', MEMBERS)).toBe('someone');
    expect(whoWords(null, MEMBERS)).toBeNull();
    expect(revisionLine({ createdAt: null, createdBy: null }, MEMBERS)).toBe('Saved earlier');
    expect(revisionLine({ createdAt: NOW - 120_000, createdBy: 'user_1' }, MEMBERS)).toBe('Less · 2 min ago');
  });

  test('a source says where it reads, how many skills, and its last sync or its problem', () => {
    expect(sourceLine(SOURCE)).toBe('main · skills · 1 skill');
    expect(sourceLine({ ...SOURCE, folder: '', skills: 3 })).toBe('main · repository root · 3 skills');
    expect(sourceState(SOURCE)).toEqual({ text: 'Synced 5 min ago at abcdef1', bad: false });
    expect(sourceState({ ...SOURCE, status: 'error', problem: 'The token was refused.' })).toEqual({ text: 'The last sync failed.', bad: true });
    expect(sourceState({ ...SOURCE, problem: 'Some skills were not synced: x (bad name)' })).toEqual({ text: 'Synced 5 min ago at abcdef1', bad: false });
    expect(sourceState({ ...SOURCE, status: 'pending' })).toEqual({ text: 'Syncing…', bad: false });
  });
});
