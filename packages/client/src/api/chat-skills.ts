import { isRecord, str } from '../read.js';
import { METRO_SLASH_SKILLS } from './metro-skills.js';
import { fetchAgentSkills } from './org-skills.js';

export interface SkillChoice {
  id: string | null;
  name: string;
  description: string;
}

export interface SkillSource {
  agent: string;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

function choiceOf(value: unknown): SkillChoice | null {
  if (!isRecord(value) || typeof value.name !== 'string' || !NAME_RE.test(value.name) || value.managed === true) return null;
  return { id: typeof value.id === 'string' && value.id !== '' ? value.id : null, name: value.name, description: str(value.description).replace(/\s+/g, ' ').trim() };
}

export function skillChoicesOf(org: readonly unknown[]): SkillChoice[] {
  const byName = new Map<string, SkillChoice>();
  for (const raw of [...METRO_SLASH_SKILLS, ...org]) {
    const choice = choiceOf(raw);
    if (choice !== null && !byName.has(choice.name)) byName.set(choice.name, choice);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const chatSkillChoices = async (org: () => Promise<readonly unknown[]>): Promise<SkillChoice[]> => skillChoicesOf(await org());

export const fetchChatSkills = (source: SkillSource): Promise<SkillChoice[]> => chatSkillChoices(() => fetchAgentSkills(source.agent));
