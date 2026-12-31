import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { SKILL_TOOL, skillSaveRequestOf } from '@metro-labs/http/mcp-server-protocol';
import { isMemberIdentity } from '@metro-labs/connectors/db/member-tokens';
import type { FileRow } from '@metro-labs/connectors/db/skills';
import type { McpDeps } from './deps.js';
import { callerTag, type McpIdentity } from './identity.js';
import type { SavedSkill, SkillSaver } from './own-skills.js';
import { errorResult, textBlock, type ToolResult } from './tool-result.js';

const NEW_SKILL = "Like every new skill, it is shared with the organization's admins only until an admin shares it with others on metro.box.";

const ADMIN_NEW = 'It is given to no agent yet and shared with the admins of your organization only: share it with people or give it to agents on metro.box.';

function savedWords(saved: SavedSkill, admin: boolean): string {
  if (!saved.changed) return `The skill ${saved.name} already holds exactly these files, so nothing changed: it stays at revision ${String(saved.revision)}.`;
  const now = `Saved the ${saved.created ? 'new skill' : 'skill'} ${saved.name}, revision ${String(saved.revision)}, as you.`;
  if (admin) return `${now} ${saved.created ? ADMIN_NEW : 'Everyone who has it gets this revision at their next load.'}`;
  const head = saved.created ? `Saved the new skill ${saved.name}, revision 1, given to this agent only. ${NEW_SKILL}` : `Saved the skill ${saved.name}, revision ${String(saved.revision)}.`;
  return `${head} It is in the ${SKILL_TOOL} tool's list in every session of this agent, and in the "/" list of metro.box chats, right away.`;
}

const outcomeOf = (saved: SavedSkill): string => (saved.created ? 'created' : saved.changed ? 'changed' : 'unchanged');

const byPath = (a: FileRow, b: FileRow): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

function answerOf(saved: SavedSkill, admin: boolean): ToolResult {
  const files = [...saved.files].sort(byPath).map((file) => ({ path: file.path, size: file.size }));
  const message = savedWords(saved, admin);
  const lines = [message, 'Its files:', ...files.map((file) => `- ${file.path} (${String(file.size)} bytes)`)];
  return { content: [textBlock(lines.join('\n'))], structuredContent: { name: saved.name, revision: saved.revision, created: saved.created, changed: saved.changed, message, files } };
}

const saverOf = (identity: McpIdentity): SkillSaver => ({ owner: identity.owner, by: isMemberIdentity(identity) ? { admin: identity.user } : { agent: identity.agent } });

export async function runSkillSave(deps: Pick<McpDeps, 'skills' | 'now'>, identity: McpIdentity, params: Record<string, unknown>): Promise<ToolResult> {
  let request;
  try {
    request = skillSaveRequestOf(params.arguments ?? {});
  } catch (err) {
    return errorResult(errMsg(err));
  }
  const tag = { ...callerTag(identity), skill: request.name, files: request.files.length };
  let saved: SavedSkill;
  try {
    saved = await deps.skills.save(saverOf(identity), request, deps.now());
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    log.info({ ...tag, revision: null, outcome: 'refused' }, 'mcp: a skill save was refused');
    return errorResult(err.message);
  }
  log.info({ ...tag, revision: saved.revision, outcome: outcomeOf(saved) }, 'mcp: a skill was saved');
  return answerOf(saved, isMemberIdentity(identity));
}
