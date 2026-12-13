import { isRecord } from './is-record.js';

export const SKILL_TOOL = 'skill';
export const SKILL_FILE_TOOL = 'skill_file';
export const SKILL_SAVE_TOOL = 'skill_save';
export const SKILL_THREAD_META = 'box.metro/thread';
export const SKILL_BY_META = 'box.metro/by';
export const FORWARD_META = 'box.metro/forward';
export const MCP_DESCRIPTION_MAX = 10_000;

export type SkillThread = 'main' | 'worker' | 'chat';
export type SkillUseBy = 'model' | 'person';

export interface SkillUseMeta {
  thread: SkillThread | null;
  by: SkillUseBy;
}

const SKILL_THREADS: readonly SkillThread[] = ['main', 'worker', 'chat'];
const SKILL_USERS: readonly SkillUseBy[] = ['model', 'person'];

export function skillUseOf(params: unknown): SkillUseMeta {
  const meta = isRecord(params) && isRecord(params._meta) ? params._meta : {};
  const thread = SKILL_THREADS.find((value) => value === meta[SKILL_THREAD_META]) ?? null;
  const by = SKILL_USERS.find((value) => value === meta[SKILL_BY_META]) ?? 'model';
  return { thread, by };
}

export const skillUseMeta = (use: SkillUseMeta): Record<string, string> => ({
  ...(use.thread === null ? {} : { [SKILL_THREAD_META]: use.thread }),
  [SKILL_BY_META]: use.by,
});

export const BUILTIN_SKILL_NAMES: readonly string[] = ['stage', 'memory'];
export const BUILTIN_SKILL_REVISION = 1;

export const builtinSkillId = (name: string): string => `metro:${name}`;
