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

export type StageAsk = { main: true } | { session: string } | { session: string; worker: string } | { session: string; path: string };

type Places = Pick<RunnerConfig, 'claudeDir' | 'cwd'>;

const WORKER_RE = /^[A-Za-z0-9_-]{1,64}$/;

type StageConfig = Pick<RunnerConfig, 'mcpUrl' | 'key'>;

export type Staged = 'ok' | 'failed';

const OLDER_DAEMON: ReadonlySet<number> = new Set([404, 405]);

export const stageUrl = (mcpUrl: string): string => `${mcpUrl.replace(/\/+$/, '')}/sessions/stage`;

async function askMetro(cfg: StageConfig, ask: StageAsk, fetcher: Fetcher, waitMs: number): Promise<number> {
  const res = await fetcher(stageUrl(cfg.mcpUrl), {
    method: 'POST',
    headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json' },
    body: JSON.stringify(ask),
    signal: AbortSignal.timeout(waitMs),
  });
  return res.status;
}

function answered(status: number): void {
  if (status < 200 || status > 299) throw new Error(`Metro answered ${String(status)}`);
}

export async function stageForRun(cfg: StageConfig, ask: StageAsk, fetcher: Fetcher = fetch): Promise<Staged> {
  let status = 0;
  try {
    status = await askMetro(cfg, ask, fetcher, STAGE_WAIT_MS);
    answered(status);
    return 'ok';
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'sdk-runner: the session could not be fetched from Metro, so it starts from what is on this server');
    return OLDER_DAEMON.has(status) ? 'ok' : 'failed';
  }
}

export const stageChat = (cfg: StageConfig, resume: string | null, fetcher: Fetcher = fetch): Promise<Staged> =>
  resume === null ? Promise.resolve('ok') : stageForRun(cfg, { session: resume }, fetcher);

const projectDir = (cfg: Places): string => join(cfg.claudeDir, 'projects', projectFolder(cfg.cwd));

function readNeed(cfg: Places, input: Record<string, unknown>): StageAsk | null {
  if (typeof input.file_path !== 'string' || !isAbsolute(input.file_path)) return null;
  const path = resolve(input.file_path);
  const at = sessionPath(relative(projectDir(cfg), path));
  return at === null || at.kind === 'top' || existsSync(path) ? null : { session: at.session, path: at.path };
}

function workerNeed(cfg: Places, session: string, to: unknown): StageAsk | null {
  if (typeof to !== 'string' || !WORKER_RE.test(to)) return null;
  return existsSync(join(projectDir(cfg), session, 'subagents', `agent-${to}.jsonl`)) ? null : { session, worker: to };
}

export function fileNeeded(cfg: Places, input: HookInput): StageAsk | null {
  if (input.hook_event_name !== 'PreToolUse' || !isRecord(input.tool_input)) return null;
  if (input.tool_name === 'Read') return readNeed(cfg, input.tool_input);
  return input.tool_name === 'SendMessage' ? workerNeed(cfg, input.session_id, input.tool_input.to) : null;
}

export function needHook(cfg: StageConfig & Places, fetcher: Fetcher = fetch): HookCallbackMatcher {
  return {
    matcher: 'SendMessage|Read',
    timeout: NEED_HOOK_SECONDS,
    hooks: [
      async (input) => {
        const ask = fileNeeded(cfg, input);
        if (ask === null) return {};
        try {
          answered(await askMetro(cfg, ask, fetcher, NEED_WAIT_MS));
        } catch (err) {
          log.warn({ err: errMsg(err) }, 'sdk-runner: a file of the session could not be fetched from Metro before the tool ran');
        }
        return {};
      },
    ],
  };
}
