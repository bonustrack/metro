import { SKILL_MD } from '@metro-labs/core/skill-check';
import { SKILL_FILE_TOOL, SKILL_TOOL } from './mcp-server-protocol.js';

export const SKILL_REVISION_META = 'box.metro/revision';
export const SKILL_EXECUTABLE_META = 'box.metro/executable';

export interface SkillAnswerFile {
  path: string;
  size: number;
  executable: boolean;
}

export interface SkillAnswer {
  name: string;
  revision: number;
  body: string;
  files: readonly SkillAnswerFile[];
}

export const skillUri = (name: string, path: string): string => `skill://${encodeURIComponent(name)}/${path.split('/').map(encodeURIComponent).join('/')}`;

export function skillAddress(uri: unknown): { name: string; path: string } | null {
  const match = typeof uri === 'string' ? /^skill:\/\/([^/]+)\/(.+)$/.exec(uri) : null;
  if (match === null) return null;
  try {
    const address = { name: decodeURIComponent(match[1] ?? ''), path: decodeURIComponent(match[2] ?? '') };
    return skillUri(address.name, address.path) === uri ? address : null;
  } catch {
    return null;
  }
}

function withArguments(body: string, given: string | undefined): string {
  if (body.includes('$ARGUMENTS')) return body.replaceAll('$ARGUMENTS', () => given ?? '');
  return given === undefined || given.trim() === '' ? body : `${body}\n\nARGUMENTS: ${given}`;
}

const fileLine = (file: SkillAnswerFile): string => `- ${file.path} (${String(file.size)} bytes${file.executable ? ', executable' : ''})`;

export function skillText(skill: SkillAnswer, given: string | undefined): string {
  const files = skill.files.filter((file) => file.path !== SKILL_MD);
  const parts = [`Skill ${skill.name}, revision ${String(skill.revision)}, from metro.box.`, withArguments(skill.body.trim(), given)];
  if (files.length > 0) parts.push([`Files of this skill. Read one with ${SKILL_FILE_TOOL} {"name": "${skill.name}", "path": "<path>", "revision": ${String(skill.revision)}}, and save a script to a file before you run it:`, ...files.map(fileLine)].join('\n'));
  return parts.join('\n\n');
}

export const builtinSkillText = (name: string, body: string, given: string | undefined): string => `Skill ${name}, one of Metro's own skills, from metro.box.\n\n${withArguments(body.trim(), given)}`;

export const builtinFileText = (name: string, path: string): string => `The skill ${name} has no file ${path}. It is one of Metro's own skills and has no files besides its instructions.`;

export const changedSkillText = (name: string, asked: number, now: number): string => `The skill ${name} changed since it was loaded: revision ${String(asked)} was asked, it is now at revision ${String(now)}. Call ${SKILL_TOOL} {"name": "${name}"} again, then read its files with the new revision.`;

export const missingFileText = (name: string, path: string, paths: readonly string[]): string => `The skill ${name} has no file ${path}. Its files: ${paths.join(', ')}.`;

export type SkillAsker = 'agent' | 'chat' | 'person';

const named = (names: readonly string[], none: string, some: string): string => (names.length === 0 ? none : `${some} ${names.join(', ')}.`);

export function unknownSkillText(asker: SkillAsker, name: string, names: readonly string[]): string {
  if (asker === 'person') return `No skill named ${name} is shared with you. ${named(names, 'No skill is shared with you yet.', 'The skills shared with you:')}`;
  if (asker === 'chat') return `No skill named ${name} is available to this agent in this chat. ${named(names, 'The people it answers here are not allowed any of its skills.', 'The skills it may use here:')}`;
  return `This agent has no skill named ${name}. ${named(names, 'No skill of this agent is listed for the model.', 'Its skills:')}`;
}
