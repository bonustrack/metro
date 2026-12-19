import { errMsg, log } from '@metro-labs/core/log';
import { CODEX_BUILT_IN, CODEX_FETCH_MS, CODEX_FRESH_MS, CODEX_REGISTRY, codexVersionOf, npmCodexVersion } from '@metro-labs/http/codex-version';

let learned: { version: string; at: number } | null = null;

export const codexVersion = (): string => codexVersionOf(learned?.version ?? null, 'gateway');

export function forgetCodexVersion(): void {
  learned = null;
}

async function latestOnNpm(): Promise<string> {
  return npmCodexVersion(await fetch(process.env.METRO_CODEX_REGISTRY ?? CODEX_REGISTRY, { signal: AbortSignal.timeout(CODEX_FETCH_MS) }));
}

export async function learnCodexVersion(now = Date.now()): Promise<string> {
  if (learned !== null && now - learned.at < CODEX_FRESH_MS) return codexVersion();
  try {
    learned = { version: await latestOnNpm(), at: now };
  } catch (err) {
    log.warn({ err: errMsg(err) }, 'gateway: the latest Codex version could not be read from npm; using the known one');
    learned = { version: learned?.version ?? CODEX_BUILT_IN, at: now };
  }
  return codexVersion();
}
