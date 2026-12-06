import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { skillDocument } from '@metro-labs/core/skill-check';
import { BUILTIN_SKILL_NAMES, BUILTIN_SKILL_REVISION, builtinSkillId } from '@metro-labs/core/skill-use';
import type { AgentSkill } from '@metro-labs/connectors/db/skills';

const SKILLS_DIR = fileURLToPath(new URL('../../../packages/cli/skills/', import.meta.url));
const RULES_FILE = 'METRO.md';
const MEMORY_SKILL = 'memory';
const MEMORY_COPY_FILE = 'MEMORY-COPY.md';

export interface BuiltinSkill extends AgentSkill {
  body: string;
}

export interface Builtins {
  rules: string;
  skills: readonly BuiltinSkill[];
  withMemoryCopy: readonly BuiltinSkill[];
}

function documentOf(dir: string, file: string): { description: string; body: string } {
  const { meta, body } = skillDocument(readFileSync(join(dir, file), 'utf8'));
  const text = body.trim();
  if (text === '') throw new Error(`Metro's own ${file} is empty in ${dir}.`);
  return { description: typeof meta.description === 'string' ? meta.description : '', body: text };
}

function builtinOf(dir: string, name: string, file = `${name.toUpperCase()}.md`): BuiltinSkill {
  const { description, body } = documentOf(dir, file);
  return { id: builtinSkillId(name), name, description, revision: BUILTIN_SKILL_REVISION, body };
}

export function readBuiltins(dir = SKILLS_DIR): Builtins {
  const skills = BUILTIN_SKILL_NAMES.map((name) => builtinOf(dir, name));
  const copy = builtinOf(dir, MEMORY_SKILL, MEMORY_COPY_FILE);
  return { rules: documentOf(dir, RULES_FILE).body, skills, withMemoryCopy: skills.map((skill) => (skill.name === MEMORY_SKILL ? copy : skill)) };
}
