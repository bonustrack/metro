import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { SKILL_TOOL, skillSaveRequestOf } from '@metro-labs/http/mcp-server-protocol';
import type { DeliveryIdentity } from '@metro-labs/connectors/db/connector-delivery';
import type { FileRow } from '@metro-labs/connectors/db/skills';
import type { McpDeps } from './deps.js';
import type { SavedSkill } from './own-skills.js';
import { errorResult, textBlock, type ToolResult } from './tool-result.js';

const NEW_SKILL = "Like every new skill, it is shared with the organization's admins only until an admin shares it with others on metro.box.";

function savedWords(saved: SavedSkill): string {
  if (!saved.changed) return `The skill ${saved.name} already holds exactly these files, so nothing changed: it stays at revision ${String(saved.revision)}.`;
  const head = saved.created ? `Saved the new skill ${saved.name}, revision 1, given to this agent only. ${NEW_SKILL}` : `Saved the skill ${saved.name}, revision ${String(saved.revision)}.`;
  return `${head} It is in the ${SKILL_TOOL} tool's list in every session of this agent, and in the "/" list of metro.box chats, right away.`;
}

const outcomeOf = (saved: SavedSkill): string => (saved.created ? 'created' : saved.changed ? 'changed' : 'unchanged');

const byPath = (a: FileRow, b: FileRow): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

function answerOf(saved: SavedSkill): ToolResult {
  const files = [...saved.files].sort(byPath).map((file) => ({ path: file.path, size: file.size }));
  const message = savedWords(saved);
  const lines = [message, 'Its files:', ...files.map((file) => `- ${file.path} (${String(file.size)} bytes)`)];
  return { content: [textBlock(lines.join('\n'))], structuredContent: { name: saved.name, revision: saved.revision, created: saved.created, changed: saved.changed, message, files } };
}

export async function runSkillSave(deps: Pick<McpDeps, 'skills' | 'now'>, identity: DeliveryIdentity, params: Record<string, unknown>): Promise<ToolResult> {
  let request;
  try {
    request = skillSaveRequestOf(params.arguments ?? {});
  } catch (err) {
    return errorResult(errMsg(err));
  }
  const tag = { agent: identity.agent, skill: request.name, files: request.files.length };
  let saved: SavedSkill;
  try {
    saved = await deps.skills.save({ owner: identity.owner, agent: identity.agent }, request, deps.now());
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    log.info({ ...tag, revision: null, outcome: 'refused' }, 'mcp: a skill save was refused');
    return errorResult(err.message);
  }
  log.info({ ...tag, revision: saved.revision, outcome: outcomeOf(saved) }, 'mcp: a skill was saved');
  return answerOf(saved);
}
