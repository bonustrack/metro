import { SKILL_NAME } from '@metro-labs/core/skill-source';

export interface SkillCall {
  name: string;
  args: string;
}

export function skillCallOf(prompt: string): SkillCall | null {
  const text = prompt.trimStart();
  if (!text.startsWith('/')) return null;
  const name = text.slice(1).split(/\s/, 1)[0] ?? '';
  return SKILL_NAME.test(name) ? { name, args: text.slice(1 + name.length).trim() } : null;
}
