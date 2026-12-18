import { errMsg, log } from '@metro-labs/core/log';
import type { FetchLike } from '@metro-labs/core/stations/oauth';
import { CODEX_BUILT_IN, CODEX_FETCH_MS, CODEX_FRESH_MS, CODEX_REGISTRY, codexVersionOf, npmCodexVersion } from '@metro-labs/http/codex-version';

let learned: { version: string; at: number } | null = null;

export const codexVersion = (): string => codexVersionOf(learned?.version ?? null, 'models');

async function latestOnNpm(fetchImpl: FetchLike): Promise<string> {
  return npmCodexVersion(await fetchImpl(process.env.METRO_CODEX_REGISTRY ?? CODEX_REGISTRY, { redirect: 'manual', signal: AbortSignal.timeout(CODEX_FETCH_MS) }));
}

export async function learnCodexVersion(fetchImpl: FetchLike, now: number): Promise<string> {
  if (learned !== null && now - learned.at < CODEX_FRESH_MS) return codexVersion();
  if ((process.env.METRO_CODEX_VERSION?.trim() ?? '') !== '') return codexVersion();
  try {
    learned = { version: await latestOnNpm(fetchImpl), at: now };
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'models: the latest Codex version could not be read from npm; using the known one');
    learned = { version: learned?.version ?? CODEX_BUILT_IN, at: now };
  }
  return codexVersion();
}
