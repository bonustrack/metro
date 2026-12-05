import { errMsg, log } from '@metro-labs/core/log';
import { SKILL_MD } from '@metro-labs/core/skill-check';
import { SKILL_FILE_TOOL, SKILL_TOOL, skillFileRequestOf, skillRequestOf } from '@metro-labs/http/mcp-server-protocol';
import { skillUseOf } from '@metro-labs/core/skill-use';
import { skillTools, type McpServerTool } from '@metro-labs/http/mcp-server-tools';
import { isTokenIdentity } from '@metro-labs/connectors/db/agent-tokens';
import type { DeliveryIdentity } from '@metro-labs/connectors/db/connector-delivery';
import type { AgentSkill, FileRow } from '@metro-labs/connectors/db/skills';
import { fileType, textOf } from '@metro-labs/connectors/skill-files';
import type { McpDeps } from './deps.js';
import type { SkillDoc } from './skill-store.js';
import { errorResult, textBlock, type ToolResult } from './tool-result.js';

export const SKILL_TOOLS: ReadonlySet<string> = new Set([SKILL_TOOL, SKILL_FILE_TOOL]);

type SkillDeps = Pick<McpDeps, 'skills' | 'now'>;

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

export async function agentSkillTools(deps: SkillDeps, identity: DeliveryIdentity): Promise<McpServerTool[]> {
  const skills = await deps.skills.assigned(identity.owner, identity.agent);
  if (skills.length === 0) return [];
  return skillTools((await listedSkills(deps, identity.owner, skills)).map((skill) => ({ name: skill.name, description: skill.description })));
}

async function unknownSkill(deps: SkillDeps, owner: string, skills: readonly AgentSkill[], name: string): Promise<ToolResult> {
  const names = (await listedSkills(deps, owner, skills)).map((skill) => skill.name);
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

async function loadSkill(deps: SkillDeps, identity: DeliveryIdentity, skills: readonly AgentSkill[], args: unknown, params: Record<string, unknown>): Promise<ToolResult> {
  let request;
  try { request = skillRequestOf(args); } catch (err) { return errorResult(errMsg(err)); }
  const skill = skills.find((held) => held.name === request.name);
  if (skill === undefined) return unknownSkill(deps, identity.owner, skills, request.name);
  const doc = await deps.skills.doc(identity.owner, skill);
  const use = skillUseOf(params);
  const key = isTokenIdentity(identity) ? identity.tokenId : null;
  deps.skills.record({ owner: identity.owner, agent: identity.agent, skill, origin: key === null ? 'box' : 'key', token: key, thread: use.thread, by: use.by, at: deps.now() });
  log.info({ agent: identity.agent, skill: skill.name, revision: skill.revision, by: use.by }, 'mcp: a skill was loaded');
  return { content: [textBlock(skillText(skill, doc, request.arguments))] };
}

const fileUri = (skill: string, path: string): string => `skill://${encodeURIComponent(skill)}/${path.split('/').map(encodeURIComponent).join('/')}`;

async function readSkillFile(deps: SkillDeps, identity: DeliveryIdentity, skills: readonly AgentSkill[], args: unknown): Promise<ToolResult> {
  let request;
  try { request = skillFileRequestOf(args); } catch (err) { return errorResult(errMsg(err)); }
  const skill = skills.find((held) => held.name === request.name);
  if (skill === undefined) return unknownSkill(deps, identity.owner, skills, request.name);
  if (request.revision !== undefined && request.revision !== skill.revision) return errorResult(`The skill ${skill.name} changed since it was loaded: revision ${String(request.revision)} was asked, it is now at revision ${String(skill.revision)}. Call ${SKILL_TOOL} {"name": "${skill.name}"} again, then read its files with the new revision.`);
  const doc = await deps.skills.doc(identity.owner, skill);
  const file = doc.files.find((held) => held.path === request.path);
  if (file === undefined) return errorResult(`The skill ${skill.name} has no file ${request.path}. Its files: ${doc.files.map((held) => held.path).join(', ')}.`);
  const bytes = await deps.skills.open(identity.owner, file.sha256);
  const text = textOf(bytes);
  if (text !== null) return { content: [textBlock(text)] };
  return { content: [{ type: 'resource', resource: { uri: fileUri(skill.name, file.path), mimeType: fileType(file.path), blob: bytes.toString('base64') } }] };
}

export async function runSkillTool(deps: SkillDeps, identity: DeliveryIdentity, name: string, params: Record<string, unknown>): Promise<ToolResult | null> {
  const skills = await deps.skills.assigned(identity.owner, identity.agent);
  if (skills.length === 0) return null;
  const args = params.arguments ?? {};
  return name === SKILL_TOOL ? loadSkill(deps, identity, skills, args, params) : readSkillFile(deps, identity, skills, args);
}
