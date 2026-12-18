import { arch, platform, release } from 'node:os';
import { log } from '@metro-labs/core/log';

export const CODEX_BUILT_IN = '0.157.1';
export const CODEX_REGISTRY = 'https://registry.npmjs.org/@openai/codex/latest';
export const CODEX_FRESH_MS = 6 * 3_600_000;
export const CODEX_FETCH_MS = 5_000;
const OVERRIDE_RE = /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?$/;
const STABLE_RE = /^\d+\.\d+\.\d+$/;
const OS_NAMES: Record<string, string> = { darwin: 'Mac OS', linux: 'Linux', win32: 'Windows' };

const parts = (version: string): number[] => version.split('.').map(Number);

function newer(a: string, b: string): boolean {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

export function codexVersionOf(learned: string | null, app: string): string {
  const wanted = process.env.METRO_CODEX_VERSION?.trim() ?? '';
  if (wanted !== '' && OVERRIDE_RE.test(wanted)) return wanted;
  if (wanted !== '') log.warn({ value: wanted }, `${app}: METRO_CODEX_VERSION is not a version like 0.157.1; using the known one`);
  return learned !== null && newer(learned, CODEX_BUILT_IN) ? learned : CODEX_BUILT_IN;
}

export async function npmCodexVersion(res: Response): Promise<string> {
  const body: unknown = await res.json();
  const version = typeof body === 'object' && body !== null && 'version' in body ? body.version : undefined;
  if (!res.ok || typeof version !== 'string' || !STABLE_RE.test(version)) throw new Error(`npm answered ${String(res.status)} without a stable version`);
  return version;
}

export const codexUserAgent = (version: string): string => `codex_cli_rs/${version} (${OS_NAMES[platform()] ?? platform()} ${release()}; ${arch()}) metro`;
