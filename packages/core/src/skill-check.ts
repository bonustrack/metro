import { isRecord } from './is-record.js';
import { SKILL_FILES_MAX, SKILL_NAME, SKILL_SET_FILE_MAX, SKILL_TOTAL_MAX, skillPath } from './skill-source.js';

export const RESERVED_SKILL_NAMES: readonly string[] = ['metro', 'stage', 'memory'];
export const ORG_SKILL_FILE_MAX = SKILL_SET_FILE_MAX;
export const SKILL_MD_MAX = 256 * 1024;
export const SKILL_MD = 'SKILL.md';

const FIELDS = new Set(['name', 'description', 'argument-hint', 'disable-model-invocation', 'user-invocable']);
const ACTIVE_FIELDS = new Set(['hooks', 'shell']);
const DESCRIPTION_MAX = 1024;
const MIB = 1024 * 1024;

export class SkillCheckError extends Error {
  constructor(message: string, readonly status: 400 | 413 = 400) {
    super(message);
  }
}

export interface SkillCheckFile {
  path: string;
  size: number;
}

export interface SkillMetadata {
  name: string;
  description: string;
}

export function checkSkillName(name: string): void {
  if (!SKILL_NAME.test(name)) throw new SkillCheckError('A skill name uses 1 to 64 lowercase letters, digits and dashes, and starts with a letter or a digit.');
  if (RESERVED_SKILL_NAMES.includes(name)) throw new SkillCheckError(`The name ${name} belongs to one of Metro's own skills. Choose another name.`);
}

function frontMatter(text: string): Record<string, unknown> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (match === null) throw new SkillCheckError('SKILL.md must start with a front matter block between two --- lines.');
  let meta: unknown;
  try {
    meta = Bun.YAML.parse(match[1] ?? '');
  } catch {
    throw new SkillCheckError('The front matter of SKILL.md is not valid YAML.');
  }
  if (!isRecord(meta)) throw new SkillCheckError('The front matter of SKILL.md must hold keys and values.');
  return meta;
}

function passiveFields(meta: Record<string, unknown>): void {
  const keys = Object.keys(meta);
  if (keys.some((key) => ACTIVE_FIELDS.has(key))) throw new SkillCheckError('A skill cannot carry hooks or shell settings.');
  const other = keys.find((key) => !FIELDS.has(key));
  if (other !== undefined) throw new SkillCheckError(`The front matter of SKILL.md may only hold name, description, argument-hint, disable-model-invocation and user-invocable, not ${other}.`);
  if (['disable-model-invocation', 'user-invocable'].some((key) => key in meta && typeof meta[key] !== 'boolean')) throw new SkillCheckError('disable-model-invocation and user-invocable must be true or false.');
  if ('argument-hint' in meta && typeof meta['argument-hint'] !== 'string') throw new SkillCheckError('argument-hint must be text.');
}

export function skillMetadata(name: string, bytes: Uint8Array): SkillMetadata {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new SkillCheckError('SKILL.md must be UTF-8 text.');
  }
  if (text.includes('\0')) throw new SkillCheckError('SKILL.md cannot hold a NUL character.');
  if (text.includes('!`')) throw new SkillCheckError('SKILL.md cannot hold a !` shell line. Skills never run commands when they load.');
  const meta = frontMatter(text);
  passiveFields(meta);
  if (meta.name !== name) throw new SkillCheckError(`The name in SKILL.md must be ${name}, the name of the skill.`);
  const description = meta.description;
  if (typeof description !== 'string' || description.trim() === '' || description.length > DESCRIPTION_MAX) throw new SkillCheckError(`SKILL.md needs a description of 1 to ${String(DESCRIPTION_MAX)} characters.`);
  return { name, description };
}

function checkPaths(name: string, files: readonly SkillCheckFile[]): void {
  const seen = new Set<string>();
  for (const file of files) {
    if (!skillPath(`${name}/${file.path}`)) throw new SkillCheckError(`${file.path} is not a usable file path. Use letters, digits, spaces, dots, dashes, underscores and parentheses, at most 7 folders deep, and SKILL.md only at the root.`);
    const key = file.path.toLowerCase();
    if (seen.has(key)) throw new SkillCheckError(`Two files share the path ${file.path}.`);
    seen.add(key);
  }
}

function checkSizes(files: readonly SkillCheckFile[]): void {
  const big = files.find((file) => file.size > ORG_SKILL_FILE_MAX);
  if (big !== undefined) throw new SkillCheckError(`${big.path} is larger than ${String(ORG_SKILL_FILE_MAX / MIB)} MiB.`, 413);
  if (files.reduce((sum, file) => sum + file.size, 0) > SKILL_TOTAL_MAX) throw new SkillCheckError(`A skill holds ${String(SKILL_TOTAL_MAX / MIB)} MiB at most.`, 413);
}

export function checkSkill(name: string, files: readonly SkillCheckFile[], manifest: Uint8Array): SkillMetadata {
  checkSkillName(name);
  if (files.length > SKILL_FILES_MAX) throw new SkillCheckError(`A skill holds ${String(SKILL_FILES_MAX)} files at most.`, 413);
  checkPaths(name, files);
  const root = files.find((file) => file.path === SKILL_MD);
  if (root === undefined) throw new SkillCheckError('A skill needs a SKILL.md file at its root.');
  if (root.size > SKILL_MD_MAX || manifest.byteLength > SKILL_MD_MAX) throw new SkillCheckError(`SKILL.md is larger than ${String(SKILL_MD_MAX / 1024)} KiB.`, 413);
  checkSizes(files);
  return skillMetadata(name, manifest);
}

const FRONT_MATTER = /^(---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/;

export interface SkillDocument {
  meta: Record<string, unknown>;
  body: string;
}

function yamlRecord(text: string): Record<string, unknown> {
  try {
    const meta: unknown = Bun.YAML.parse(text);
    return isRecord(meta) ? meta : {};
  } catch {
    return {};
  }
}

export function skillDocument(text: string): SkillDocument {
  const match = FRONT_MATTER.exec(text);
  if (match === null) return { meta: {}, body: text };
  return { meta: yamlRecord(match[2] ?? ''), body: text.slice(match[0].length) };
}

export const withSkillName = (text: string, name: string): string =>
  text.replace(FRONT_MATTER, (_all: string, open: string, head: string, close: string) => `${open}${head.replace(/^name:.*$/m, `name: ${name}`)}${close}`);
