import { errMsg, log } from '@metro-labs/core/log';
import { SKILL_MD } from '@metro-labs/core/skill-check';
import { SKILL_FILE_TOOL, SKILL_TOOL, skillFileRequestOf, skillRequestOf } from '@metro-labs/http/mcp-server-protocol';
import { skillUseOf } from '@metro-labs/core/skill-use';
import { skillTools, type McpServerTool, type SkillLabel } from '@metro-labs/http/mcp-server-tools';
import { isTokenIdentity } from '@metro-labs/connectors/db/agent-tokens';
import type { AskerAccess } from '@metro-labs/connectors/db/asker-access';
import { isMemberIdentity } from '@metro-labs/connectors/db/member-tokens';
import type { AgentSkill, FileRow } from '@metro-labs/connectors/db/skills';
import { fileType, textOf } from '@metro-labs/connectors/skill-files';
import type { BuiltinSkill } from './builtin-skills.js';
import type { McpDeps } from './deps.js';
import { callerTag, type McpIdentity } from './identity.js';
import type { SkillDoc } from './skill-store.js';
import { errorResult, textBlock, type ToolResult } from './tool-result.js';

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
  return skillTools((await listedSkills(deps, identity.owner, held.own)).map(labelOf), held.builtins.map(labelOf), isMemberIdentity(identity));
}

async function unknownSkill(deps: SkillDeps, identity: McpIdentity, held: HeldSkills, name: string): Promise<ToolResult> {
  const names = [...held.builtins, ...(await listedSkills(deps, identity.owner, held.own))].map((skill) => skill.name);
  if (isMemberIdentity(identity)) return errorResult(`No skill named ${name} is shared with you. ${names.length === 0 ? 'No skill is shared with you yet.' : `The skills shared with you: ${names.join(', ')}.`}`);
  if (held.chat) return errorResult(`No skill named ${name} is available to this agent in this chat. ${names.length === 0 ? 'The people it answers here are not allowed any of its skills.' : `The skills it may use here: ${names.join(', ')}.`}`);
  const known = names.length === 0 ? 'No skill of this agent is listed for the model.' : `Its skills: ${names.join(', ')}.`;
  return errorResult(`This agent has no skill named ${name}. ${known}`);
}

function withArguments(body: string, given: string | undefined): string {
  if (body.includes('$ARGUMENTS')) return body.replaceAll('$ARGUMENTS', () => given ?? '');
  return given === undefined || given.trim() === '' ? body : `${body}\n\nARGUMENTS: ${given}`;
}

const fileLine = (file: FileRow): string => `- ${file.path} (${String(file.size)} bytes${file.executable ? ', executable' : ''})`;

function skillText(skill: AgentSkill, doc: SkillDoc, given: string | undefined): string {
  const files = doc.files.filter((file) => file.path !== SKILL_MD);
  const parts = [`Skill ${skill.name}, revision ${String(skill.revision)}, from metro.box.`, withArguments(doc.body.trim(), given)];
  if (files.length > 0) parts.push([`Files of this skill. Read one with ${SKILL_FILE_TOOL} {"name": "${skill.name}", "path": "<path>", "revision": ${String(skill.revision)}}, and save a script to a file before you run it:`, ...files.map(fileLine)].join('\n'));
  return parts.join('\n\n');
}

const builtinText = (skill: BuiltinSkill, given: string | undefined): string => `Skill ${skill.name}, one of Metro's own skills, from metro.box.\n\n${withArguments(skill.body, given)}`;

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
    return { content: [textBlock(builtinText(builtin, request.arguments))] };
  }
  const skill = held.own.find((one) => one.name === request.name);
  if (skill === undefined) return unknownSkill(deps, identity, held, request.name);
  const doc = await deps.skills.doc(identity.owner, skill);
  recordUse(deps, identity, skill, params);
  return { content: [textBlock(skillText(skill, doc, request.arguments))] };
}

export const fileUri = (skill: string, path: string): string => `skill://${encodeURIComponent(skill)}/${path.split('/').map(encodeURIComponent).join('/')}`;

async function readSkillFile(deps: SkillDeps, identity: McpIdentity, held: HeldSkills, args: unknown): Promise<ToolResult> {
  let request;
  try { request = skillFileRequestOf(args); } catch (err) { return errorResult(errMsg(err)); }
  if (held.builtins.some((skill) => skill.name === request.name)) return errorResult(`The skill ${request.name} has no file ${request.path}. It is one of Metro's own skills and has no files besides its instructions.`);
  const skill = held.own.find((one) => one.name === request.name);
  if (skill === undefined) return unknownSkill(deps, identity, held, request.name);
  if (request.revision !== undefined && request.revision !== skill.revision) return errorResult(`The skill ${skill.name} changed since it was loaded: revision ${String(request.revision)} was asked, it is now at revision ${String(skill.revision)}. Call ${SKILL_TOOL} {"name": "${skill.name}"} again, then read its files with the new revision.`);
  const doc = await deps.skills.doc(identity.owner, skill);
  const file = doc.files.find((one) => one.path === request.path);
  if (file === undefined) return errorResult(`The skill ${skill.name} has no file ${request.path}. Its files: ${doc.files.map((one) => one.path).join(', ')}.`);
  const bytes = await deps.skills.open(identity.owner, file.sha256);
  const text = textOf(bytes);
  if (text !== null) return { content: [textBlock(text)] };
  return { content: [{ type: 'resource', resource: { uri: fileUri(skill.name, file.path), mimeType: fileType(file.path), blob: bytes.toString('base64') } }] };
}

export async function runSkillTool(deps: SkillDeps, identity: McpIdentity, name: string, params: Record<string, unknown>, builtins: readonly BuiltinSkill[], access: AskerAccess | null, read?: readonly AgentSkill[]): Promise<ToolResult | null> {
  const held = await heldSkills(deps, identity, builtins, access, read);
  if (held === null) return null;
  const args = params.arguments ?? {};
  return name === SKILL_TOOL ? loadSkill(deps, identity, held, args, params) : readSkillFile(deps, identity, held, args);
}
