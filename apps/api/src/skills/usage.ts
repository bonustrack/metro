import { BUILTIN_SKILL_NAMES, builtinSkillId } from '@metro-labs/core/skill-use';
import { ApiError } from '@metro-labs/http/api-error';
import { agentCounts, builtinCounts, recentSkillUses, skillCounts, usesPerDay, type BuiltinCount, type DayCount, type UsageRange } from '@metro-labs/connectors/db/skill-uses';
import { accessOf, maySkill, type Access } from '../roles/access.js';
import { readableSkill } from './read.js';
import type { Caller, SkillsDeps } from './model.js';

const DAY_MS = 86_400_000;
const RANGES = [7, 30] as const;

type Days = (typeof RANGES)[number];

interface UsageWindow extends UsageRange {
  days: Days;
}

interface PerDay {
  day: string;
  uses: number;
}

interface UsageHead {
  days: Days;
  since: string;
  total: number;
  perDay: PerDay[];
}

interface BuiltinUsage {
  id: string;
  name: string;
  uses: number;
  lastUsedAt: string | null;
  agents: number;
}

interface SkillsUsage extends UsageHead {
  skills: { id: string; name: string; uses: number; lastUsedAt: string | null; agents: number; createdAt: string }[];
  builtins: BuiltinUsage[];
  agents: { id: string; name: string | null; uses: number; skills: number }[];
}

interface SkillUsage extends UsageHead {
  agents: { id: string; name: string | null; uses: number; lastUsedAt: string }[];
  recent: { id: string; at: string; agent: string | null; agentName: string | null; by: string; thread: string | null; origin: string; revision: number }[];
}

const iso = (ms: number): string => new Date(ms).toISOString();

function daysOf(raw: string | null): Days {
  if (raw === null) return 7;
  const days = RANGES.find((range) => String(range) === raw);
  if (days === undefined) throw new ApiError('days must be 7 or 30.', 400);
  return days;
}

function windowOf(owner: string, raw: string | null, now: number, skills?: readonly string[]): UsageWindow {
  const days = daysOf(raw);
  const until = Math.floor(now / DAY_MS) * DAY_MS + DAY_MS;
  return { owner, days, since: until - days * DAY_MS, until, ...(skills === undefined ? {} : { skills }) };
}

function headOf(window: UsageWindow, counts: readonly DayCount[]): UsageHead {
  const byDay = new Map(counts.map((count) => [count.day, count.uses]));
  const perDay = Array.from({ length: window.days }, (_, day) => ({ day: iso(window.since + day * DAY_MS).slice(0, 10), uses: byDay.get(day) ?? 0 }));
  return { days: window.days, since: iso(window.since), total: perDay.reduce((sum, day) => sum + day.uses, 0), perDay };
}

function byUses(a: { uses: number; name: string | null; id: string }, b: { uses: number; name: string | null; id: string }): number {
  if (a.uses !== b.uses) return b.uses - a.uses;
  return (a.name ?? a.id).localeCompare(b.name ?? b.id);
}

const BUILTINS = BUILTIN_SKILL_NAMES.map((name) => ({ id: builtinSkillId(name), name }));

const counted = (access: Access): readonly string[] | undefined => (access.admin ? undefined : [...access.skills, ...BUILTINS.map((one) => one.id)]);

function builtinsOf(counts: readonly BuiltinCount[]): BuiltinUsage[] {
  return BUILTINS.map(({ id, name }) => {
    const count = counts.find((row) => row.skill === id);
    return { id, name, uses: count?.uses ?? 0, lastUsedAt: count === undefined ? null : iso(count.lastUsedAt), agents: count?.agents ?? 0 };
  }).sort(byUses);
}

export async function usageOverview(deps: SkillsDeps, caller: Caller, rawDays: string | null): Promise<SkillsUsage> {
  const db = deps.db();
  const access = await accessOf(db, caller.session);
  const window = windowOf(caller.owner, rawDays, deps.now(), counted(access));
  const [days, skills, builtins, agents] = await Promise.all([usesPerDay(db, window), skillCounts(db, window), builtinCounts(db, window, BUILTINS.map((one) => one.id)), agentCounts(db, window)]);
  return {
    ...headOf(window, days),
    skills: skills.filter((row) => maySkill(access, row.id)).sort(byUses).map((row) => ({ id: row.id, name: row.name, uses: row.uses, lastUsedAt: row.lastUsedAt === null ? null : iso(row.lastUsedAt), agents: row.agents, createdAt: iso(row.createdAt) })),
    builtins: builtinsOf(builtins),
    agents: agents.sort(byUses).map((row) => ({ id: row.id, name: row.name, uses: row.uses, skills: row.skills })),
  };
}

export async function skillUsage(deps: SkillsDeps, caller: Caller, rawId: string, rawDays: string | null): Promise<SkillUsage> {
  const window = windowOf(caller.owner, rawDays, deps.now());
  const skill = await readableSkill(deps.db(), caller, rawId);
  const db = deps.db();
  const [days, agents, recent] = await Promise.all([usesPerDay(db, window, skill.id), agentCounts(db, window, skill.id), recentSkillUses(db, caller.owner, skill.id)]);
  return {
    ...headOf(window, days),
    agents: agents.sort(byUses).map((row) => ({ id: row.id, name: row.name, uses: row.uses, lastUsedAt: iso(row.lastUsedAt) })),
    recent: recent.map((row) => ({ id: row.id, at: iso(row.at), agent: row.agent, agentName: row.agentName, by: row.by, thread: row.thread, origin: row.origin, revision: row.revision })),
  };
}
