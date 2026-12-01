import { parseId } from '@metro-labs/core/ids';
import { ApiError } from '@metro-labs/http/api-error';
import type { Session } from '@metro-labs/http/user-token';
import type { Database } from '../db/client.js';
import type { SkillListRow, SkillOrigin } from '../db/skills.js';

export const SKILLS_USAGE_MAX = 1024 * 1024 * 1024;
export const AGENT_SKILLS_MAX = 64;
export const AGENT_SKILL_BYTES_MAX = 32 * 1024 * 1024;

export interface SkillLimits {
  usage: number;
  agentSkills: number;
  agentBytes: number;
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface SkillsDeps {
  db: () => Database;
  seal: () => Buffer | null;
  fetch: Fetch;
  now: () => number;
  limits?: Partial<SkillLimits>;
}

export interface Caller {
  session: Session;
  owner: string;
}

export interface SkillRow {
  id: string;
  name: string;
  description: string;
  origin: SkillOrigin;
  source: string | null;
  revision: number;
  size: number;
  updatedAt: number;
  updatedBy: string | null;
  agents: string[];
}

export const limitsOf = (deps: Pick<SkillsDeps, 'limits'>): SkillLimits => ({ usage: SKILLS_USAGE_MAX, agentSkills: AGENT_SKILLS_MAX, agentBytes: AGENT_SKILL_BYTES_MAX, ...deps.limits });

export function sealKey(deps: Pick<SkillsDeps, 'seal'>): Buffer {
  const key = deps.seal();
  if (key === null) throw new ApiError('Skills are not set up on this server: METRO_CONNECTORS_KEY is unset.', 503);
  return key;
}

export function admin(caller: Caller): void {
  if (caller.session.role !== 'admin') throw new ApiError('Only an admin of the organization can change skills.', 403);
}

export const noSkill = (): ApiError => new ApiError('no such skill', 404);

export function skillId(raw: string): string {
  const id = parseId(raw);
  if (id === null) throw noSkill();
  return id;
}

export function readOnly(origin: SkillOrigin): void {
  if (origin === 'github') throw new ApiError('This skill comes from a GitHub source. Change it in its repository, then sync the source.', 409);
}

export const skillRow = (row: SkillListRow, agents: readonly string[]): SkillRow => ({
  id: row.id,
  name: row.name,
  description: row.description,
  origin: row.origin,
  source: row.source,
  revision: row.revision,
  size: row.size,
  updatedAt: row.updatedAt,
  updatedBy: row.updatedBy,
  agents: [...agents],
});
