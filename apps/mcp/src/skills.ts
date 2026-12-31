import { errMsg, log } from '@metro-labs/core/log';
import { SKILL_FILE_TOOL, SKILL_TOOL, skillFileRequestOf, skillRequestOf } from '@metro-labs/http/mcp-server-protocol';
import { skillUseOf } from '@metro-labs/core/skill-use';
import { skillTools, type McpServerTool, type SkillLabel } from '@metro-labs/http/mcp-server-tools';
import { builtinFileText, builtinSkillText, changedSkillText, missingFileText, skillText, skillUri, unknownSkillText } from '@metro-labs/http/skill-answers';
import { isTokenIdentity } from '@metro-labs/connectors/db/agent-tokens';
import type { AskerAccess } from '@metro-labs/connectors/db/asker-access';
import { isMemberIdentity } from '@metro-labs/connectors/db/member-tokens';
import type { AgentSkill } from '@metro-labs/connectors/db/skills';
import { fileType, textOf } from '@metro-labs/connectors/skill-files';
import type { BuiltinSkill } from './builtin-skills.js';
import type { McpDeps } from './deps.js';
import { callerTag, type McpIdentity } from './identity.js';
import { errorResult, textBlock, type ToolResult } from './tool-result.js';
import { maySaveSkills } from './tools.js';

export const SKILL_TOOLS: ReadonlySet<string> = new Set([SKILL_TOOL, SKILL_FILE_TOOL]);

export type SkillDeps = Pick<McpDeps, 'skills' | 'now'>;

export interface HeldSkills {
  own: readonly AgentSkill[];
  builtins: readonly BuiltinSkill[];
  chat: boolean;
}

async function listedOf(deps: SkillDeps, owner: string, skill: AgentSkill): Promise<boolean> {
  try {
    return (await deps.skills.doc(owner, skill)).listed;
  } catch (err) {
    log.warn({ skill: skill.id, err: errMsg(err) }, 'mcp: a skill could not be read for the skill list');
    return true;
  }
}

async function listedSkills(deps: SkillDeps, owner: string, skills: readonly AgentSkill[]): Promise<AgentSkill[]> {
  const listed = await Promise.all(skills.map(async (skill) => ((await listedOf(deps, owner, skill)) ? [skill] : [])));
  return listed.flat();
}

const labelOf = (skill: AgentSkill): SkillLabel => ({ name: skill.name, description: skill.description });

export async function heldSkills(deps: SkillDeps, identity: McpIdentity, builtins: readonly BuiltinSkill[], access: AskerAccess | null, read?: readonly AgentSkill[]): Promise<HeldSkills | null> {
  const own = isMemberIdentity(identity) ? await deps.skills.shared(identity) : (read ?? (await deps.skills.assigned(identity.owner, identity.agent)));
  if (own.length === 0 && builtins.length === 0) return null;
  return { own: access === null ? own : own.filter((skill) => access.skills.has(skill.id)), builtins, chat: access !== null };
}

export async function agentSkillTools(deps: SkillDeps, identity: McpIdentity, builtins: readonly BuiltinSkill[], read?: readonly AgentSkill[]): Promise<McpServerTool[]> {
  const held = await heldSkills(deps, identity, builtins, null, read);
  if (held === null) return [];
  return skillTools((await listedSkills(deps, identity.owner, held.own)).map(labelOf), held.builtins.map(labelOf), isMemberIdentity(identity), maySaveSkills(identity));
}

async function unknownSkill(deps: SkillDeps, identity: McpIdentity, held: HeldSkills, name: string): Promise<ToolResult> {
  const names = [...held.builtins, ...(await listedSkills(deps, identity.owner, held.own))].map((skill) => skill.name);
  return errorResult(unknownSkillText(isMemberIdentity(identity) ? 'person' : held.chat ? 'chat' : 'agent', name, names));
}

const userOf = (identity: McpIdentity): { agent: string | null; user: string | null } => (isMemberIdentity(identity) ? { agent: null, user: identity.user } : { agent: identity.agent, user: null });

export function recordUse(deps: SkillDeps, identity: McpIdentity, skill: AgentSkill, params: Record<string, unknown>): void {
  const use = skillUseOf(params);
  const key = isMemberIdentity(identity) || isTokenIdentity(identity) ? identity.tokenId : null;
  deps.skills.record({ owner: identity.owner, ...userOf(identity), skill, origin: key === null ? 'box' : 'key', token: key, thread: use.thread, by: use.by, at: deps.now() });
  log.info({ ...callerTag(identity), skill: skill.name, revision: skill.revision, by: use.by }, 'mcp: a skill was loaded');
}

async function loadSkill(deps: SkillDeps, identity: McpIdentity, held: HeldSkills, args: unknown, params: Record<string, unknown>): Promise<ToolResult> {
  let request;
  try { request = skillRequestOf(args); } catch (err) { return errorResult(errMsg(err)); }
  const builtin = held.builtins.find((skill) => skill.name === request.name);
  if (builtin !== undefined) {
    recordUse(deps, identity, builtin, params);
    return { content: [textBlock(builtinSkillText(builtin.name, builtin.body, request.arguments))] };
  }
  const skill = held.own.find((one) => one.name === request.name);
  if (skill === undefined) return unknownSkill(deps, identity, held, request.name);
  const doc = await deps.skills.doc(identity.owner, skill);
  recordUse(deps, identity, skill, params);
  return { content: [textBlock(skillText({ ...skill, ...doc }, request.arguments))] };
}

async function readSkillFile(deps: SkillDeps, identity: McpIdentity, held: HeldSkills, args: unknown): Promise<ToolResult> {
  let request;
  try { request = skillFileRequestOf(args); } catch (err) { return errorResult(errMsg(err)); }
  if (held.builtins.some((skill) => skill.name === request.name)) return errorResult(builtinFileText(request.name, request.path));
  const skill = held.own.find((one) => one.name === request.name);
  if (skill === undefined) return unknownSkill(deps, identity, held, request.name);
  if (request.revision !== undefined && request.revision !== skill.revision) return errorResult(changedSkillText(skill.name, request.revision, skill.revision));
  const doc = await deps.skills.doc(identity.owner, skill);
  const file = doc.files.find((one) => one.path === request.path);
  if (file === undefined) return errorResult(missingFileText(skill.name, request.path, doc.files.map((one) => one.path)));
  const bytes = await deps.skills.open(identity.owner, file.sha256);
  const text = textOf(bytes);
  if (text !== null) return { content: [textBlock(text)] };
  return { content: [{ type: 'resource', resource: { uri: skillUri(skill.name, file.path), mimeType: fileType(file.path), blob: bytes.toString('base64') } }] };
}

export async function runSkillTool(deps: SkillDeps, identity: McpIdentity, name: string, params: Record<string, unknown>, builtins: readonly BuiltinSkill[], access: AskerAccess | null, read?: readonly AgentSkill[]): Promise<ToolResult | null> {
  const held = await heldSkills(deps, identity, builtins, access, read);
  if (held === null) return null;
  const args = params.arguments ?? {};
  return name === SKILL_TOOL ? loadSkill(deps, identity, held, args, params) : readSkillFile(deps, identity, held, args);
}
