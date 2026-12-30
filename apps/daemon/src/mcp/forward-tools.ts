import { errMsg, log } from '@metro-labs/core/log';
import { SKILL_SAVE_TOOL, SKILL_THREAD_META, skillUseOf, type SkillThread } from '@metro-labs/core/skill-use';
import { chatCallMeta, MEMORY_TOOL, MEMORY_WRITER_META } from '@metro-labs/http/mcp-server-protocol';
import { agentMemory } from '../agent-memory/agent-memory.js';
import { OLD_MEMORY_LEFT } from '../agent-memory/old-memory.js';
import { errorResult, type ConnectorResult } from '../mcp-server/answers.js';
import { callConnectorTool, refreshConnectorTools } from '../mcp-server/connector-tools.js';

export const OLD_MEMORY_TOOLS: ReadonlySet<string> = new Set(['memory_write', 'memory_edit', 'memory_delete', 'memory_move']);

export const OLD_MEMORY_TOOL = 'This tool is gone: read and change memory with the memory tool (mcp__metro__memory).';

export interface ForwardMeta {
  thread: SkillThread | null;
  routine?: boolean;
  askers?: readonly string[] | null;
}

export const askersMeta = (askers: readonly string[] | null | undefined): Record<string, unknown> => (askers === null || askers === undefined ? {} : chatCallMeta(askers));

export function callThread(params: unknown, chat: boolean): SkillThread | null {
  if (chat) return 'chat';
  const { thread } = skillUseOf(params);
  return thread === 'chat' ? null : thread;
}

function metaOf(meta: ForwardMeta): Record<string, unknown> | null {
  const marks = { ...(meta.thread === null ? {} : { [SKILL_THREAD_META]: meta.thread }), ...(meta.routine === true ? { [MEMORY_WRITER_META]: 'routine' } : {}), ...askersMeta(meta.askers) };
  return Object.keys(marks).length === 0 ? null : marks;
}

async function refreshAfterSave(): Promise<void> {
  try {
    await refreshConnectorTools();
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'mcp-server: the skill list could not be read again after a skill was saved');
  }
}

export async function forwardCall(name: string, args: Record<string, unknown>, meta: ForwardMeta): Promise<ConnectorResult> {
  if (name === MEMORY_TOOL && agentMemory()?.held() === true) return errorResult(OLD_MEMORY_LEFT);
  const result = await callConnectorTool(name, args, {}, metaOf(meta));
  if (name === SKILL_SAVE_TOOL && result.isError !== true) await refreshAfterSave();
  return result;
}
