import { baseFromSegment } from '../auth/daemon.js';
import { isRecord, str } from '../read.js';
import { call } from './client.js';
import { fetchAgentSkills } from './org-skills.js';

export interface SkillChoice {
  name: string;
  description: string;
}

export interface SkillSource {
  host: string;
  agent: string;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const FAILED = 'The skills of this agent could not be loaded.';

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function choiceOf(value: unknown): SkillChoice | null {
  if (!isRecord(value) || typeof value.name !== 'string' || !NAME_RE.test(value.name) || value.managed === true) return null;
  return { name: value.name, description: str(value.description).replace(/\s+/g, ' ').trim() };
}

export function skillChoicesOf(body: unknown, org: readonly unknown[] = []): SkillChoice[] {
  const answer = isRecord(body) ? body : {};
  const loaded = isRecord(answer.org) ? answer.org.skills : [];
  const byName = new Map<string, SkillChoice>();
  for (const raw of [...listOf(answer.skills), ...org, ...listOf(loaded)]) {
    const choice = choiceOf(raw);
    if (choice !== null && !byName.has(choice.name)) byName.set(choice.name, choice);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function chatSkillChoices(box: () => Promise<unknown>, org: () => Promise<readonly unknown[]>): Promise<SkillChoice[]> {
  const [own, given] = await Promise.allSettled([box(), org()]);
  if (own.status === 'rejected' && given.status === 'rejected') throw own.reason instanceof Error ? own.reason : new Error(FAILED);
  return skillChoicesOf(own.status === 'fulfilled' ? own.value : null, given.status === 'fulfilled' ? given.value : []);
}

export const fetchChatSkills = (source: SkillSource): Promise<SkillChoice[]> =>
  chatSkillChoices(
    () => call({ method: 'GET', base: `${baseFromSegment(source.host)}/api/claude/skills` }),
    () => fetchAgentSkills(source.agent),
  );
