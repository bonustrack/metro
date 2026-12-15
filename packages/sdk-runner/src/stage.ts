import { existsSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { HookCallbackMatcher, HookInput } from '@anthropic-ai/claude-agent-sdk';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { sessionPath } from '@metro-labs/core/session-paths';
import type { RunnerConfig } from './config.js';
import { projectFolder } from './session-store.js';

const STAGE_WAIT_MS = 10 * 60_000;
const NEED_WAIT_MS = 330_000;
const NEED_HOOK_SECONDS = 360;

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export type StageAsk = { main: true } | { session: string } | { session: string; workers: true } | { session: string; worker: string } | { session: string; path: string };

type StageConfig = Pick<RunnerConfig, 'mcpUrl' | 'key'>;

export const stageUrl = (mcpUrl: string): string => `${mcpUrl.replace(/\/+$/, '')}/sessions/stage`;

async function askMetro(cfg: StageConfig, ask: StageAsk, fetcher: Fetcher, waitMs: number): Promise<void> {
  const res = await fetcher(stageUrl(cfg.mcpUrl), {
    method: 'POST',
    headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json' },
    body: JSON.stringify(ask),
    signal: AbortSignal.timeout(waitMs),
  });
  if (!res.ok) throw new Error(`Metro answered ${String(res.status)}`);
}

export async function stageForRun(cfg: StageConfig, ask: StageAsk, fetcher: Fetcher = fetch): Promise<void> {
  try {
    await askMetro(cfg, ask, fetcher, STAGE_WAIT_MS);
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'sdk-runner: the session could not be fetched from Metro, so it starts from what is on this server');
  }
}

export const stageChat = (cfg: StageConfig, resume: string | null): Promise<void> =>
  resume === null ? Promise.resolve() : stageForRun(cfg, { session: resume });

function readNeed(cfg: Pick<RunnerConfig, 'claudeDir' | 'cwd'>, input: Record<string, unknown>): StageAsk | null {
  if (typeof input.file_path !== 'string' || !isAbsolute(input.file_path)) return null;
  const path = resolve(input.file_path);
  const at = sessionPath(relative(join(cfg.claudeDir, 'projects', projectFolder(cfg.cwd)), path));
  return at === null || at.kind === 'top' || existsSync(path) ? null : { session: at.session, path: at.path };
}

export function fileNeeded(cfg: Pick<RunnerConfig, 'claudeDir' | 'cwd'>, input: HookInput): StageAsk | null {
  if (input.hook_event_name !== 'PreToolUse' || !isRecord(input.tool_input)) return null;
  if (input.tool_name === 'Read') return readNeed(cfg, input.tool_input);
  if (input.tool_name !== 'SendMessage') return null;
  const to = input.tool_input.to;
  return typeof to === 'string' ? { session: input.session_id, worker: to } : { session: input.session_id, workers: true };
}

export function needHook(cfg: StageConfig & Pick<RunnerConfig, 'claudeDir' | 'cwd'>, fetcher: Fetcher = fetch): HookCallbackMatcher {
  return {
    matcher: 'SendMessage|Read',
    timeout: NEED_HOOK_SECONDS,
    hooks: [
      async (input) => {
        const ask = fileNeeded(cfg, input);
        if (ask === null) return {};
        try {
          await askMetro(cfg, ask, fetcher, NEED_WAIT_MS);
        } catch (err) {
          log.warn({ err: errMsg(err) }, 'sdk-runner: a file of the session could not be fetched from Metro before the tool ran');
        }
        return {};
      },
    ],
  };
}
