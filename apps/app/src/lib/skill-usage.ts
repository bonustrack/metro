import { whenLabel } from '@metro-labs/client/api/when';
import type { DayUses, SkillsUsage, SkillThread, SkillUse, SkillUses, UsageDays, UsesRow } from '@metro-labs/client/api/skill-usage';
import { countWords, type StatTile } from './call-stats.js';

const DAY_MS = 86_400_000;
const MOST_USED = 5;

export const LIST_DAYS: UsageDays = 30;

export const USES_COUNTED_FROM = Date.UTC(2026, 11, 5);

const COUNTED_FROM_WORDS = new Date(USES_COUNTED_FROM).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });

export const COUNTED_NOTE = `Uses are counted from ${COUNTED_FROM_WORDS}, each time an agent loads a skill through Metro.`;

export const DAY_CHOICES: { value: '7' | '30'; label: string }[] = [
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
];

const CHOICE_DAYS: Record<'7' | '30', UsageDays> = { '7': 7, '30': 30 };

export const daysOfChoice = (choice: '7' | '30'): UsageDays => CHOICE_DAYS[choice];

export const choiceOfDays = (days: UsageDays): '7' | '30' => (days === 7 ? '7' : '30');

const plural = (count: number, one: string, many: string): string => (count === 1 ? `1 ${one}` : `${countWords(count)} ${many}`);

export const usesWords = (count: number): string => plural(count, 'use', 'uses');

const agentsWords = (count: number): string => plural(count, 'agent', 'agents');

export const skillsWords = (count: number): string => plural(count, 'skill', 'skills');

export const daysWords = (days: UsageDays): string => `in the last ${String(days)} days`;

export const lastUsedLine = (lastUsedAt: string, now = Date.now()): string => `Last used ${whenLabel(lastUsedAt, now)}`;

export function rowLine(uses: SkillUses | undefined, days: UsageDays, now = Date.now()): string {
  if (uses === undefined || uses.lastUsedAt === null) return 'Never used';
  if (uses.uses === 0) return lastUsedLine(uses.lastUsedAt, now);
  return `${usesWords(uses.uses)} in ${String(days)} days · ${whenLabel(uses.lastUsedAt, now)}`;
}

export const allSkills = (usage: Pick<SkillsUsage, 'skills' | 'builtins'>): UsesRow[] => [...usage.skills, ...usage.builtins];

export const everUsed = (usage: Pick<SkillsUsage, 'skills' | 'builtins'>): boolean => allSkills(usage).some((skill) => skill.lastUsedAt !== null);

export function noUsesWords(usage: Pick<SkillsUsage, 'skills' | 'builtins' | 'days'>): string {
  return everUsed(usage) ? `No skill was loaded ${daysWords(usage.days)}.` : `No skill has been loaded yet. ${COUNTED_NOTE}`;
}

export const NO_SKILL_USE = `No agent has loaded this skill yet. ${COUNTED_NOTE}`;

const TILE_LABELS = { uses: 'Uses', used: 'Skills used', agents: 'Agents' } as const;

const TILE_DETAILS = { used: 'loaded at least once', agents: 'loaded at least one skill' } as const;

export const OVERVIEW_LABELS: readonly string[] = [TILE_LABELS.uses, TILE_LABELS.used, TILE_LABELS.agents];

export const overviewDetails = (days: UsageDays): readonly string[] => [daysWords(days), TILE_DETAILS.used, TILE_DETAILS.agents];

export function overviewTiles(usage: SkillsUsage): StatTile[] {
  const skills = allSkills(usage);
  const used = skills.filter((skill) => skill.uses > 0).length;
  return [
    { label: TILE_LABELS.uses, value: countWords(usage.total), detail: daysWords(usage.days), danger: false },
    { label: TILE_LABELS.used, value: `${countWords(used)} of ${countWords(skills.length)}`, detail: TILE_DETAILS.used, danger: false },
    { label: TILE_LABELS.agents, value: countWords(usage.agents.length), detail: TILE_DETAILS.agents, danger: false },
  ];
}

const byUses = (a: UsesRow, b: UsesRow): number => b.uses - a.uses || a.name.localeCompare(b.name);

export const mostUsed = (usage: Pick<SkillsUsage, 'skills' | 'builtins'>): UsesRow[] => allSkills(usage).filter((skill) => skill.uses > 0).sort(byUses).slice(0, MOST_USED);

export const isBuiltin = (usage: Pick<SkillsUsage, 'builtins'>, skill: UsesRow): boolean => usage.builtins.some((builtin) => builtin.id === skill.id);

export const METRO_SKILL_WORDS = "Metro's own skill";

export function mostUsedLine(skill: UsesRow, now = Date.now(), builtin = false): string {
  return [builtin ? METRO_SKILL_WORDS : null, agentsWords(skill.agents), skill.lastUsedAt === null ? null : `last used ${whenLabel(skill.lastUsedAt, now)}`].filter((part) => part !== null).join(' · ');
}

export type UnusedStep = 30 | 60 | 90 | 'never';

export interface UnusedGroup {
  step: UnusedStep;
  label: string;
  skills: SkillUses[];
}

const UNUSED_ORDER: readonly UnusedStep[] = [30, 60, 90, 'never'];

const UNUSED_LABEL: Record<UnusedStep, string> = { 30: 'No use in 30 days', 60: 'No use in 60 days', 90: 'No use in 90 days', never: 'Never used' };

export const UNUSED_NOTE = 'A skill added in the last 30 days is not listed until it has had 30 days to be used.';

const quietSince = (skill: SkillUses): number => (skill.lastUsedAt === null ? Math.max(Date.parse(skill.createdAt), USES_COUNTED_FROM) : Date.parse(skill.lastUsedAt));

export function unusedStep(skill: SkillUses, now = Date.now()): UnusedStep | null {
  const quiet = (now - quietSince(skill)) / DAY_MS;
  if (!(quiet >= 30)) return null;
  if (skill.lastUsedAt === null) return 'never';
  return quiet >= 90 ? 90 : quiet >= 60 ? 60 : 30;
}

const byQuiet = (a: SkillUses, b: SkillUses): number => quietSince(a) - quietSince(b) || a.name.localeCompare(b.name);

export function unusedGroups(skills: readonly SkillUses[], now = Date.now()): UnusedGroup[] {
  return UNUSED_ORDER.map((step) => ({ step, label: UNUSED_LABEL[step], skills: skills.filter((skill) => unusedStep(skill, now) === step).sort(byQuiet) })).filter((group) => group.skills.length > 0);
}

export const unusedLine = (skill: SkillUses, now = Date.now()): string =>
  skill.lastUsedAt === null ? `Added ${whenLabel(skill.createdAt, now)}` : lastUsedLine(skill.lastUsedAt, now);

export function dayTimes(perDay: readonly Pick<DayUses, 'day'>[]): number[] {
  return perDay.map((row) => {
    const [year = 0, month = 1, day = 1] = row.day.split('-').map(Number);
    return new Date(year, month - 1, day).getTime();
  });
}

export const DAY_BUCKET_MS = DAY_MS;

const THREAD_WORDS: Record<SkillThread, string> = { main: 'in the main thread', worker: 'in a worker', chat: 'in a chat' };

export function recentLine(use: SkillUse): string {
  const who = use.by === 'person' ? 'Asked for by a person' : 'Chosen by the agent';
  return [use.thread === null ? who : `${who} ${THREAD_WORDS[use.thread]}`, use.origin === 'key' ? 'with an access key' : null, use.revision > 0 ? `revision ${String(use.revision)}` : null]
    .filter((part) => part !== null)
    .join(' · ');
}

export const agentName = (name: string | null): string => name ?? 'Removed agent';

export function skillTotalWords(usage: { total: number; days: UsageDays; agents: readonly unknown[] }): string {
  if (usage.total === 0) return `No use ${daysWords(usage.days)}.`;
  return `${usesWords(usage.total)} ${daysWords(usage.days)}, by ${agentsWords(usage.agents.length)}.`;
}
