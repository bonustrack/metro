import { METRO_SKILLS, type BoxSkillSync } from '@metro-labs/client/api/box-skills';
import type { ClaudeSkill, SkillListing } from '@metro-labs/client/api/claude';
import type { SkillRow } from '@metro-labs/client/api/org-skills';
import { whenLabel } from '@metro-labs/client/api/when';
import { skillLine } from './skill-words.js';

const isMetroName = (name: string): boolean => METRO_SKILLS.some((metro) => metro === name);

export function metroSkillsOf(skills: readonly ClaudeSkill[]): ClaudeSkill[] {
  return METRO_SKILLS.flatMap((name) => skills.find((skill) => skill.name === name) ?? []);
}

export interface ServerFacts {
  sync: BoxSkillSync | null;
  shadowed: ReadonlySet<string>;
}

export function serverFactsOf(listing: SkillListing): ServerFacts {
  const local = listing.skills.filter((skill) => !isMetroName(skill.name)).map((skill) => skill.name);
  const reported = (listing.org?.skills ?? []).filter((skill) => skill.shadowed).map((skill) => skill.name);
  return { sync: listing.org, shadowed: new Set([...local, ...reported]) };
}

export function waitsForServer(skill: Pick<SkillRow, 'name' | 'revision'>, sync: BoxSkillSync): boolean {
  if (sync.loadedAt === null) return true;
  const loaded = sync.skills.find((one) => one.name === skill.name);
  return loaded === undefined || (loaded.revision !== null && loaded.revision !== skill.revision);
}

export const SHADOWED_LINE = 'A skill on the server with this name takes priority';

export function givenLine(skill: SkillRow, facts: ServerFacts | null): string {
  if (facts === null) return skillLine(skill);
  if (facts.shadowed.has(skill.name)) return SHADOWED_LINE;
  return facts.sync !== null && waitsForServer(skill, facts.sync) ? `Waiting for the server · ${skillLine(skill)}` : skillLine(skill);
}

export interface SyncWords {
  title: string;
  detail: string | null;
  bad: boolean;
}

const OLD_SERVER: SyncWords = { title: 'This server does not load organization skills yet', detail: 'Update Metro on it to load them.', bad: false };

const ago = (at: number, now: number): string => whenLabel(new Date(at).toISOString(), now);

export function syncWords(sync: BoxSkillSync | null, given: readonly SkillRow[] | undefined, now = Date.now()): SyncWords {
  if (sync === null) return OLD_SERVER;
  const last = sync.loadedAt === null ? null : `Last loaded ${ago(sync.loadedAt, now)}`;
  if (sync.problem !== null) return { title: sync.problem, detail: last, bad: true };
  if (sync.loadedAt === null || (given ?? []).some((skill) => waitsForServer(skill, sync))) return { title: 'Waiting for the server', detail: last, bad: false };
  return { title: `Loaded on the server ${ago(sync.loadedAt, now)}`, detail: null, bad: false };
}

const THROUGH_METRO: SyncWords = { title: 'The agent loads these skills from Metro when it needs one', detail: null, bad: false };

export const serverWords = (listing: Pick<SkillListing, 'org' | 'throughMetro'>, given: readonly SkillRow[] | undefined, now = Date.now()): SyncWords =>
  listing.throughMetro ? THROUGH_METRO : syncWords(listing.org, given, now);
