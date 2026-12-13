import { errMsg, log } from '@metro-labs/core/log';
import type { RunnerConfig } from './config.js';

const STAGE_WAIT_MS = 10 * 60_000;

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export type StageAsk = { main: true } | { session: string };

export const stageUrl = (mcpUrl: string): string => `${mcpUrl.replace(/\/+$/, '')}/sessions/stage`;

export async function stageForRun(cfg: Pick<RunnerConfig, 'mcpUrl' | 'key'>, ask: StageAsk, fetcher: Fetcher = fetch): Promise<void> {
  try {
    const res = await fetcher(stageUrl(cfg.mcpUrl), {
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json' },
      body: JSON.stringify(ask),
      signal: AbortSignal.timeout(STAGE_WAIT_MS),
    });
    if (!res.ok) throw new Error(`Metro answered ${String(res.status)}`);
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'sdk-runner: the session could not be fetched from Metro, so it starts from what is on this server');
  }
}

export const stageChat = (cfg: Pick<RunnerConfig, 'mcpUrl' | 'key'>, resume: string | null): Promise<void> =>
  resume === null ? Promise.resolve() : stageForRun(cfg, { session: resume });
