import type { OrganizationRow } from '@metro-labs/client/api/auth';
import type { CopiedSkills, SkillRow } from '@metro-labs/client/api/org-skills';
import { namedSegment } from '@metro-labs/client/auth/org-segment';
import { copyTargets } from './organization-copy.js';

export const copiedSkillsHash = (destination: OrganizationRow): string => `#/${namedSegment(destination.id, destination.slug)}/skills`;

export function copyOffered(admin: boolean, organizations: { data: OrganizationRow[] | undefined; error: Error | null }, source: string | null): boolean | null {
  if (!admin || organizations.error !== null) return false;
  if (organizations.data === undefined) return null;
  return copyTargets(organizations.data, source).length > 0;
}

export const pickedSkills = (skills: readonly SkillRow[], unpicked: ReadonlySet<string>): SkillRow[] => skills.filter((skill) => !unpicked.has(skill.id));

export function withPick(unpicked: ReadonlySet<string>, id: string, on: boolean): ReadonlySet<string> {
  const next = new Set(unpicked);
  if (on) next.delete(id);
  else next.add(id);
  return next;
}

export const pickAll = (skills: readonly SkillRow[], on: boolean): ReadonlySet<string> => (on ? new Set() : new Set(skills.map((skill) => skill.id)));

const skillCount = (n: number): string => `${String(n)} skill${n === 1 ? '' : 's'}`;

export const copyButtonWords = (count: number): string => (count === 0 ? 'Copy' : `Copy ${skillCount(count)}`);

export function copyResultTitle(answer: CopiedSkills, destination: string): string {
  return answer.copied.length === 0 ? `No skill was copied to ${destination}` : `${skillCount(answer.copied.length)} copied to ${destination}`;
}

export function copyResultText(answer: CopiedSkills): string {
  if (answer.skipped.length === 0) return 'Every skill you picked is there now. Give them to agents in that organization.';
  return `${skillCount(answer.skipped.length)} not copied, see why below. Nothing there was changed or replaced.`;
}
