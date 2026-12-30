import { createHash } from 'node:crypto';
import { errMsg, log } from '@metro-labs/core/log';
import { SKILL_MD } from '@metro-labs/core/skill-check';
import type { AgentSkill } from '@metro-labs/connectors/db/skills';
import { fileType, textOf } from '@metro-labs/connectors/skill-files';
import type { BuiltinSkill } from './builtin-skills.js';
import type { McpIdentity } from './identity.js';
import { INVALID_PARAMS, RpcError } from './rpc-error.js';
import { fileUri, recordUse, type HeldSkills, type SkillDeps } from './skills.js';

export const SKILLS_EXTENSION = 'io.modelcontextprotocol/skills';

const STANDARD_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED_NAME = 'anthropic-skills';
const TOTAL_MAX = 16 * 1024 * 1024;
const NONE: HeldSkills = { own: [], builtins: [], chat: false };

interface ServedFile {
  path: string;
  sha256: string;
  size: number;
}

export interface SkillEntry {
  uri: string;
  frontmatter: Record<string, unknown>;
  resources: { uri: string; digest: string; size: number }[];
}

export interface SkillReader {
  deps: SkillDeps;
  identity: McpIdentity;
  held: HeldSkills | null;
}

const servable = (skill: AgentSkill): boolean => STANDARD_NAME.test(skill.name) && skill.name !== RESERVED_NAME;

const small = (entry: SkillEntry): boolean => entry.resources.reduce((sum, file) => sum + file.size, 0) <= TOTAL_MAX;

const entryOf = (name: string, meta: Record<string, unknown>, files: readonly ServedFile[]): SkillEntry => ({
  uri: fileUri(name, SKILL_MD),
  frontmatter: meta,
  resources: files.map((file) => ({ uri: fileUri(name, file.path), digest: `sha256:${file.sha256}`, size: file.size })),
});

const builtinEntry = (skill: BuiltinSkill): SkillEntry => entryOf(skill.name, skill.meta, [{ path: SKILL_MD, sha256: createHash('sha256').update(skill.source).digest('hex'), size: skill.source.length }]);

async function ownEntry(reader: SkillReader, skill: AgentSkill): Promise<SkillEntry> {
  const doc = await reader.deps.skills.doc(reader.identity.owner, skill);
  return entryOf(skill.name, doc.meta, doc.files);
}

async function listedEntry(reader: SkillReader, skill: AgentSkill): Promise<SkillEntry[]> {
  try {
    const entry = await ownEntry(reader, skill);
    return small(entry) ? [entry] : [];
  } catch (err) {
    log.warn({ skill: skill.id, err: errMsg(err) }, 'mcp: a skill could not be read for skills/list');
    return [];
  }
}

export async function skillEntries(reader: SkillReader): Promise<SkillEntry[]> {
  const { own, builtins } = reader.held ?? NONE;
  const entries = await Promise.all(own.filter(servable).map((skill) => listedEntry(reader, skill)));
  return [...builtins.map(builtinEntry), ...entries.flat()];
}

function addressOf(uri: unknown): { name: string; path: string } | null {
  const match = typeof uri === 'string' ? /^skill:\/\/([^/]+)\/(.+)$/.exec(uri) : null;
  if (match === null) return null;
  try {
    const address = { name: decodeURIComponent(match[1] ?? ''), path: decodeURIComponent(match[2] ?? '') };
    return fileUri(address.name, address.path) === uri ? address : null;
  } catch {
    return null;
  }
}

const unknown = (what: string): RpcError => new RpcError(INVALID_PARAMS, `Unknown ${what}: this server has nothing at that address for you.`);

export async function skillEntry(reader: SkillReader, uri: unknown): Promise<SkillEntry> {
  const address = addressOf(uri);
  if (address?.path !== SKILL_MD) throw unknown('skill');
  const { own, builtins } = reader.held ?? NONE;
  const builtin = builtins.find((skill) => skill.name === address.name);
  if (builtin !== undefined) return builtinEntry(builtin);
  const skill = own.find((one) => one.name === address.name);
  if (skill === undefined) throw unknown('skill');
  return ownEntry(reader, skill);
}

async function fileOf(reader: SkillReader, name: string, path: string): Promise<{ skill: AgentSkill; bytes: Buffer }> {
  const { own, builtins } = reader.held ?? NONE;
  const builtin = builtins.find((skill) => skill.name === name);
  if (builtin !== undefined && path === SKILL_MD) return { skill: builtin, bytes: builtin.source };
  const skill = own.find((one) => one.name === name);
  if (skill === undefined) throw unknown('resource');
  const file = (await reader.deps.skills.doc(reader.identity.owner, skill)).files.find((one) => one.path === path);
  if (file === undefined) throw unknown('resource');
  return { skill, bytes: await reader.deps.skills.open(reader.identity.owner, file.sha256) };
}

export async function skillResource(reader: SkillReader, uri: unknown, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const address = addressOf(uri);
  if (address === null) throw unknown('resource');
  const { skill, bytes } = await fileOf(reader, address.name, address.path);
  if (address.path === SKILL_MD) recordUse(reader.deps, reader.identity, skill, params);
  const text = textOf(bytes);
  const exact = text !== null && Buffer.from(text, 'utf8').equals(bytes);
  return { uri, mimeType: fileType(address.path), ...(exact ? { text } : { blob: bytes.toString('base64') }) };
}
