import { expect, test } from 'bun:test';
import type { OrganizationRow } from '@metro-labs/client/api/auth';
import { toSkillRow, type CopiedSkills, type SkillRow } from '@metro-labs/client/api/org-skills';
import { copiedSkillsHash, copyButtonWords, copyOffered, copyResultText, copyResultTitle, pickAll, pickedSkills, withPick } from '../src/lib/skill-copy.js';

const source: OrganizationRow = { id: 'org_SOURCE00000000', name: 'Snapshot Labs', slug: 'snapshot-labs', role: 'admin', avatar: null, agents: null };
const destination: OrganizationRow = { ...source, id: 'org_DESTINATION0000', name: 'Stage Labs', slug: 'stage-labs' };
const skill = (id: string, name: string): SkillRow => toSkillRow({ id, name }) ?? ({} as SkillRow);
const skills = [skill('skill000001', 'alpha'), skill('skill000002', 'beta'), skill('skill000003', 'gamma')];

test('the copy is offered only to an admin of another organization, and waits for the organization list', () => {
  const loaded = { data: [source, destination], error: null };
  expect(copyOffered(true, loaded, source.id)).toBe(true);
  expect(copyOffered(false, loaded, source.id)).toBe(false);
  expect(copyOffered(true, { data: [source, { ...destination, role: 'member' }], error: null }, source.id)).toBe(false);
  expect(copyOffered(true, loaded, null)).toBe(false);
  expect(copyOffered(true, { data: undefined, error: null }, source.id)).toBeNull();
  expect(copyOffered(true, { data: undefined, error: new Error('down') }, source.id)).toBe(false);
  expect(copyOffered(false, { data: undefined, error: null }, source.id)).toBe(false);
});

test('every skill is picked until the person unticks it, and Select all or none covers the list', () => {
  expect(pickedSkills(skills, new Set())).toEqual(skills);
  const unpicked = withPick(new Set(), 'skill000002', false);
  expect(pickedSkills(skills, unpicked).map((row) => row.name)).toEqual(['alpha', 'gamma']);
  expect(withPick(unpicked, 'skill000002', true).size).toBe(0);
  expect(unpicked.size).toBe(1);
  expect(pickedSkills(skills, pickAll(skills, false))).toEqual([]);
  expect(pickedSkills(skills, pickAll(skills, true))).toEqual(skills);
});

test('the button and the result say how many skills, in plain words', () => {
  expect(copyButtonWords(0)).toBe('Copy');
  expect(copyButtonWords(1)).toBe('Copy 1 skill');
  expect(copyButtonWords(21)).toBe('Copy 21 skills');
  const all: CopiedSkills = { organization: destination.id, copied: [{ id: 'skill000001', name: 'alpha', copy: 'copy0000001' }], skipped: [] };
  expect(copyResultTitle(all, 'Stage Labs')).toBe('1 skill copied to Stage Labs');
  expect(copyResultText(all)).toBe('Every skill you picked is there now. Give them to agents in that organization.');
  const some: CopiedSkills = { ...all, skipped: [{ id: 'skill000002', name: 'beta', reason: 'The other organization already has a skill with this name.' }, { id: 'skill000003', name: null, reason: 'gone' }] };
  expect(copyResultText(some)).toBe('2 skills not copied, see why below. Nothing there was changed or replaced.');
  expect(copyResultTitle({ ...some, copied: [] }, 'Stage Labs')).toBe('No skill was copied to Stage Labs');
});

test('the result opens the Skills of the other organization, by slug when it has a usable one', () => {
  expect(copiedSkillsHash(destination)).toBe('#/stage-labs/skills');
  expect(copiedSkillsHash({ ...destination, slug: null })).toBe('#/org_DESTINATION0000/skills');
  expect(copiedSkillsHash({ ...destination, slug: 'settings' })).toBe('#/org_DESTINATION0000/skills');
});
