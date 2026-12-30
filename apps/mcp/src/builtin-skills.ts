import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { skillDocument } from '@metro-labs/core/skill-check';
import { BUILTIN_SKILL_NAMES, BUILTIN_SKILL_REVISION, builtinSkillId } from '@metro-labs/core/skill-use';
import type { AgentSkill } from '@metro-labs/connectors/db/skills';

const SKILLS_DIR = fileURLToPath(new URL('../../../packages/cli/skills/', import.meta.url));
const RULES_FILE = 'METRO.md';

export interface BuiltinSkill extends AgentSkill {
  body: string;
  meta: Record<string, unknown>;
  source: Buffer;
}

export interface Builtins {
  rules: string;
  skills: readonly BuiltinSkill[];
}

function documentOf(dir: string, file: string): Pick<BuiltinSkill, 'description' | 'body' | 'meta' | 'source'> {
  const source = readFileSync(join(dir, file));
  const { meta, body } = skillDocument(source.toString('utf8'));
  const text = body.trim();
  if (text === '') throw new Error(`Metro's own ${file} is empty in ${dir}.`);
  return { description: typeof meta.description === 'string' ? meta.description : '', body: text, meta, source };
}

function builtinOf(dir: string, name: string): BuiltinSkill {
  return { id: builtinSkillId(name), name, revision: BUILTIN_SKILL_REVISION, ...documentOf(dir, `${name.toUpperCase()}.md`) };
}

export function readBuiltins(dir = SKILLS_DIR): Builtins {
  return { rules: documentOf(dir, RULES_FILE).body, skills: BUILTIN_SKILL_NAMES.map((name) => builtinOf(dir, name)) };
}
