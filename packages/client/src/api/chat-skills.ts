import { baseFromSegment } from '../auth/daemon.js';
import { isRecord, str } from '../read.js';
import { call } from './client.js';

export interface SkillChoice {
  name: string;
  description: string;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function choiceOf(value: unknown): SkillChoice | null {
  if (!isRecord(value) || typeof value.name !== 'string' || !NAME_RE.test(value.name) || value.managed === true) return null;
  return { name: value.name, description: str(value.description).replace(/\s+/g, ' ').trim() };
}

export function skillChoicesOf(body: unknown): SkillChoice[] {
  const answer = isRecord(body) ? body : {};
  const org = isRecord(answer.org) ? answer.org.skills : [];
  const byName = new Map<string, SkillChoice>();
  for (const raw of [...listOf(answer.skills), ...listOf(org)]) {
    const choice = choiceOf(raw);
    if (choice !== null && !byName.has(choice.name)) byName.set(choice.name, choice);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function fetchChatSkills(host: string): Promise<SkillChoice[]> {
  return skillChoicesOf(await call({ method: 'GET', base: `${baseFromSegment(host)}/api/claude/skills` }));
}
