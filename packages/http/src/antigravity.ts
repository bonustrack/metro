import { createHash, randomUUID } from 'node:crypto';
import { isRecord } from '@metro-labs/core/is-record';
import type { FetchLike } from '@metro-labs/core/stations/oauth';

const CODE_ASSIST = 'https://cloudcode-pa.googleapis.com';
const CODE_ASSIST_DAILY = 'https://daily-cloudcode-pa.googleapis.com';
const API = 'v1internal';
const CLI_VERSION = '1.6.1';
const CLI_BUILD = '1048171266';
const IDE_TYPE = 9;
const PLUGIN_TYPE = 2;
const LIST_TIMEOUT_MS = 15_000;
const MESSAGE_MAX = 300;

export const CLIENT_NAME = 'antigravity';
export const SYSTEM_PREFIX =
  'You are Antigravity, a powerful agentic AI coding assistant designed by the Google Deepmind team working on Advanced Agentic Coding.You are pair programming with a USER to solve their coding task. The task may require creating a new codebase, modifying or debugging an existing codebase, or simply answering a question.**Absolute paths only****Proactiveness**';

const PLATFORMS: Record<string, number> = { 'darwin-x64': 1, 'darwin-arm64': 2, 'linux-x64': 3, 'linux-arm64': 4, 'win32-x64': 5 };

const GO_ARCH: Record<string, string> = { x64: 'amd64', arm64: 'arm64' };

const osType = (): string => (process.platform === 'darwin' ? 'darwin' : process.platform === 'win32' ? 'windows' : 'linux');

export const clientMetadata = (project: string | null): Record<string, unknown> => ({
  ideType: IDE_TYPE,
  platform: PLATFORMS[`${process.platform}-${process.arch}`] ?? 0,
  pluginType: PLUGIN_TYPE,
  ...(project === null ? {} : { duetProject: project }),
});

export const clientHeaders = (): Record<string, string> => ({
  'user-agent': `${CLIENT_NAME}/cli/${CLI_VERSION} (aidev_client; os_type=${osType()}; arch=${GO_ARCH[process.arch] ?? process.arch}; cl=${CLI_BUILD}; auth_method=consumer)`,
});

export type Bases = string | string[];

const listed = (override: Bases): string[] => (typeof override === 'string' ? [override] : override);

export const generateBases = (override?: Bases): string[] => (override === undefined ? [CODE_ASSIST_DAILY, CODE_ASSIST] : listed(override));

export const setupBases = (override?: Bases): string[] => (override === undefined ? [CODE_ASSIST, CODE_ASSIST_DAILY] : listed(override));

export const methodUrl = (base: string, method: string): string => `${base}/${API}:${method}`;

export const operationUrl = (base: string, name: string): string => `${base}/${API}/${name}`;

export const requestId = (): string => `agent-${randomUUID()}`;

const boot = randomUUID();

export function machineSessionId(account: string): string {
  const hex = createHash('sha256').update(`${boot}\n${account}`).digest('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-');
}

export class CodeAssistError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface GeminiAccount {
  accessToken: string;
  project: string;
}

export interface GeminiModel {
  id: string;
  name: string;
  remaining: number | null;
  resetAt: string | null;
}

interface ListOptions {
  bases?: Bases;
  fetchImpl?: FetchLike;
}

function modelOf(id: string, raw: unknown): GeminiModel {
  const entry = isRecord(raw) ? raw : {};
  const quota = isRecord(entry.quotaInfo) ? entry.quotaInfo : {};
  const fraction = typeof quota.remainingFraction === 'number' ? quota.remainingFraction : null;
  const resetAt = typeof quota.resetTime === 'string' ? quota.resetTime : null;
  return { id, name: typeof entry.displayName === 'string' && entry.displayName !== '' ? entry.displayName : id, remaining: fraction ?? (resetAt === null ? null : 0), resetAt };
}

function refusalOf(body: unknown, status: number): CodeAssistError {
  const said = isRecord(body) && isRecord(body.error) && typeof body.error.message === 'string' ? body.error.message : '';
  return new CodeAssistError(said === '' ? `Google answered ${String(status)}` : said.slice(0, MESSAGE_MAX), status);
}

async function listFrom(base: string, account: GeminiAccount, fetchImpl: FetchLike): Promise<GeminiModel[]> {
  const res = await fetchImpl(methodUrl(base, 'fetchAvailableModels'), {
    method: 'POST',
    headers: { authorization: `Bearer ${account.accessToken}`, 'content-type': 'application/json', ...clientHeaders(), 'x-machine-session-id': machineSessionId(account.project) },
    body: JSON.stringify({ project: account.project }),
    redirect: 'manual',
    signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw refusalOf(body, res.status);
  const models = isRecord(body) && isRecord(body.models) ? body.models : {};
  return Object.entries(models)
    .filter(([id]) => id.startsWith('gemini'))
    .map(([id, raw]) => modelOf(id, raw));
}

const retryable = (err: unknown): boolean => !(err instanceof CodeAssistError) || err.status >= 500;

export async function availableModels(account: GeminiAccount, options: ListOptions = {}): Promise<GeminiModel[]> {
  const bases = generateBases(options.bases);
  let last: Error = new CodeAssistError('no Code Assist endpoint to call', 502);
  for (const base of bases) {
    try {
      return await listFrom(base, account, options.fetchImpl ?? fetch);
    } catch (err) {
      if (!retryable(err)) throw err;
      last = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw last;
}
