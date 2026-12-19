import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { HookCallbackMatcher } from '@anthropic-ai/claude-agent-sdk';
import { errMsg, log } from '@metro-labs/core/log';
import type { RunnerConfig } from './config.js';
import { projectFolder } from './session-store.js';
import { fileNeeded, needHook, stageChat, stageUrl, type StageAsk, type Staged } from './stage.js';

const FILE_WAIT_MS = 10 * 60_000;
const NEED_HOOK_SECONDS = 360;

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

type FileConfig = Pick<RunnerConfig, 'mcpUrl' | 'key' | 'claudeDir' | 'cwd' | 'computer'>;

const projectDir = (cfg: FileConfig): string => join(cfg.claudeDir, 'projects', projectFolder(cfg.cwd));

export function localPathOf(cfg: FileConfig, ask: StageAsk): string | null {
  if ('main' in ask) return null;
  if ('worker' in ask) return join(projectDir(cfg), ask.session, 'subagents', `agent-${ask.worker}.jsonl`);
  return 'path' in ask ? join(projectDir(cfg), ask.path) : join(projectDir(cfg), `${ask.session}.jsonl`);
}

async function received(res: Response, dest: string): Promise<void> {
  if (res.body === null) throw new Error('Metro answered no file');
  mkdirSync(dirname(dest), { recursive: true });
  const part = `${dest}.metro-${String(process.pid)}.part`;
  try {
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(part, { mode: 0o600 }));
    renameSync(part, dest);
  } catch (err) {
    rmSync(part, { force: true });
    throw err;
  }
}

export async function fetchFile(cfg: FileConfig, ask: StageAsk, fetcher: Fetcher = fetch, waitMs = FILE_WAIT_MS): Promise<Staged> {
  const dest = localPathOf(cfg, ask);
  if (dest === null || existsSync(dest)) return 'ok';
  try {
    const res = await fetcher(stageUrl(cfg.mcpUrl), {
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...ask, file: true }),
      signal: AbortSignal.timeout(waitMs),
    });
    if (res.status === 404) return 'ok';
    if (res.status !== 200) throw new Error(`Metro answered ${String(res.status)}`);
    await received(res, dest);
    return 'ok';
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'sdk-runner: a file of the session could not be fetched from Metro into this runner');
    return 'failed';
  }
}

export const stageFor = (cfg: RunnerConfig, resume: string | null, fetcher: Fetcher = fetch): Promise<Staged> => {
  if (cfg.computer === null) return stageChat(cfg, resume, fetcher);
  return resume === null ? Promise.resolve('ok') : fetchFile(cfg, { session: resume }, fetcher);
};

export function needFor(cfg: FileConfig, fetcher: Fetcher = fetch): HookCallbackMatcher {
  if (cfg.computer === null) return needHook(cfg, fetcher);
  return {
    matcher: 'SendMessage|Read',
    timeout: NEED_HOOK_SECONDS,
    hooks: [
      async (input) => {
        const ask = fileNeeded(cfg, input);
        if (ask !== null) await fetchFile(cfg, ask, fetcher);
        return {};
      },
    ],
  };
}
