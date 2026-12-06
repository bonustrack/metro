import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import type { RunnerConfig } from './config.js';

const MEMORY_WAIT_MS = 15_000;
const SECTION_MAX = 64 * 1024;

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export const MEMORY_UNREAD = `# Memory
Metro could not read your memory index when this session started. When you need your memory, view /memories/MEMORY.md with Metro's memory tool (mcp__metro__memory); if that tool is not listed, you have no memory for now.`;

export const memoryUrl = (mcpUrl: string): string => `${mcpUrl.replace(/\/+$/, '')}/memory/prompt`;

async function askedSection(cfg: Pick<RunnerConfig, 'mcpUrl' | 'key'>, fetcher: Fetcher): Promise<string> {
  const res = await fetcher(memoryUrl(cfg.mcpUrl), { headers: { authorization: `Bearer ${cfg.key}` }, signal: AbortSignal.timeout(MEMORY_WAIT_MS) });
  if (!res.ok) throw new Error(`Metro answered ${String(res.status)}`);
  const body: unknown = await res.json();
  const section = isRecord(body) && typeof body.section === 'string' ? body.section.trim() : '';
  if (section === '' || section.length > SECTION_MAX) throw new Error('Metro answered no memory section');
  return section;
}

export async function sessionMemory(cfg: Pick<RunnerConfig, 'mcpUrl' | 'key'>, fetcher: Fetcher = fetch): Promise<string> {
  try {
    const section = await askedSection(cfg, fetcher);
    log.info({ from: 'metro' }, 'sdk-runner: the session starts with the memory section');
    return section;
  } catch (err) {
    log.warn({ err: errMsg(err), from: 'fallback' }, 'sdk-runner: Metro gave no memory section, so the session starts without the memory index');
    return MEMORY_UNREAD;
  }
}

export const AUTO_MEMORY_OFF: Readonly<Record<string, string>> = { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' };

export function appended(parts: readonly (string | null)[]): string {
  return parts.filter((part): part is string => part !== null && part !== '').join('\n\n');
}
