import { and, desc, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm';
import type { Database } from './database.js';
import { agents, skillUses } from './schema.js';
import { skills } from './skill-schema.js';

export type SkillUseRow = typeof skillUses.$inferSelect;

export type NewSkillUse = Omit<SkillUseRow, 'agentName'>;

const SKILL_USE_NAME_MAX = 256;
const SKILL_USES_RECENT = 50;
const DAY_MS = 86_400_000;

export interface UsageRange {
  owner: string;
  since: number;
  until: number;
  skills?: readonly string[];
}

export interface DayCount {
  day: number;
  uses: number;
}

export interface SkillCount {
  id: string;
  name: string;
  createdAt: number;
  uses: number;
  agents: number;
  lastUsedAt: number | null;
}

export interface BuiltinCount {
  skill: string;
  uses: number;
  agents: number;
  lastUsedAt: number;
}

export interface AgentCount {
  id: string;
  name: string | null;
  uses: number;
  skills: number;
  lastUsedAt: number;
}

export interface RecentUse {
  id: string;
  at: number;
  agent: string;
  agentName: string | null;
  by: SkillUseRow['by'];
  thread: SkillUseRow['thread'];
  origin: SkillUseRow['origin'];
  revision: number;
}

const whole = (expression: SQL): SQL<number> => sql<number>`(${expression})::int`;

const inRange = (range: UsageRange, skill?: string): SQL | undefined =>
  and(
    eq(skillUses.owner, range.owner),
    gte(skillUses.at, range.since),
    lt(skillUses.at, range.until),
    skill === undefined ? undefined : eq(skillUses.skill, skill),
    range.skills === undefined ? undefined : inArray(skillUses.skill, [...range.skills]),
  );

const agentJoin = (owner: string): SQL | undefined => and(eq(agents.id, skillUses.agent), eq(agents.owner, owner));

const agentNameOf = sql<string | null>`coalesce(max(${agents.name}), max(${agents.host}), (array_agg(${skillUses.agentName} order by ${skillUses.at} desc) filter (where ${skillUses.agentName} is not null))[1])`;

export async function recordSkillUse(db: Database, row: NewSkillUse): Promise<void> {
  const agentName = sql<string | null>`(select left(coalesce(${agents.name}, ${agents.host}), ${SKILL_USE_NAME_MAX}) from ${agents} where ${agents.id} = ${row.agent} and ${agents.owner} = ${row.owner})`;
  await db.insert(skillUses).values({ ...row, agentName });
}

export async function usesPerDay(db: Database, range: UsageRange, skill?: string): Promise<DayCount[]> {
  const day = whole(sql`(${skillUses.at} - ${range.since}::bigint) / ${DAY_MS}::bigint`);
  return db.select({ day, uses: whole(sql`count(*)`) }).from(skillUses).where(inRange(range, skill)).groupBy(sql`1`);
}

export async function skillCounts(db: Database, range: UsageRange): Promise<SkillCount[]> {
  const counted = db
    .select({ skill: skillUses.skill, uses: whole(sql`count(*)`).as('uses'), agents: whole(sql`count(distinct ${skillUses.agent})`).as('agents') })
    .from(skillUses)
    .where(inRange(range))
    .groupBy(skillUses.skill)
    .as('counted');
  const last = db
    .select({ skill: skillUses.skill, at: sql<number>`max(${skillUses.at})`.mapWith(Number).as('last_at') })
    .from(skillUses)
    .where(eq(skillUses.owner, range.owner))
    .groupBy(skillUses.skill)
    .as('last');
  return db
    .select({
      id: skills.id,
      name: skills.name,
      createdAt: skills.createdAt,
      uses: sql<number>`coalesce(${counted.uses}, 0)`.mapWith(Number),
      agents: sql<number>`coalesce(${counted.agents}, 0)`.mapWith(Number),
      lastUsedAt: last.at,
    })
    .from(skills)
    .leftJoin(counted, eq(counted.skill, skills.id))
    .leftJoin(last, eq(last.skill, skills.id))
    .where(eq(skills.owner, range.owner));
}

export async function builtinCounts(db: Database, range: UsageRange, ids: readonly string[]): Promise<BuiltinCount[]> {
  if (ids.length === 0) return [];
  const inside = sql`${skillUses.at} >= ${range.since} and ${skillUses.at} < ${range.until}`;
  return db
    .select({
      skill: skillUses.skill,
      uses: whole(sql`count(*) filter (where ${inside})`),
      agents: whole(sql`count(distinct ${skillUses.agent}) filter (where ${inside})`),
      lastUsedAt: sql<number>`max(${skillUses.at})`.mapWith(Number),
    })
    .from(skillUses)
    .where(and(eq(skillUses.owner, range.owner), inArray(skillUses.skill, [...ids])))
    .groupBy(skillUses.skill);
}

export async function agentCounts(db: Database, range: UsageRange, skill?: string): Promise<AgentCount[]> {
  return db
    .select({
      id: skillUses.agent,
      name: agentNameOf,
      uses: whole(sql`count(*)`),
      skills: whole(sql`count(distinct ${skillUses.skill})`),
      lastUsedAt: sql<number>`max(${skillUses.at})`.mapWith(Number),
    })
    .from(skillUses)
    .leftJoin(agents, agentJoin(range.owner))
    .where(inRange(range, skill))
    .groupBy(skillUses.agent);
}

export async function recentSkillUses(db: Database, owner: string, skill: string, limit = SKILL_USES_RECENT): Promise<RecentUse[]> {
  return db
    .select({
      id: skillUses.id,
      at: skillUses.at,
      agent: skillUses.agent,
      agentName: sql<string | null>`coalesce(${agents.name}, ${agents.host}, ${skillUses.agentName})`,
      by: skillUses.by,
      thread: skillUses.thread,
      origin: skillUses.origin,
      revision: skillUses.revision,
    })
    .from(skillUses)
    .leftJoin(agents, agentJoin(owner))
    .where(and(eq(skillUses.owner, owner), eq(skillUses.skill, skill)))
    .orderBy(desc(skillUses.at), desc(skillUses.id))
    .limit(limit);
}
