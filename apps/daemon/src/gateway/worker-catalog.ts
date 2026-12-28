import { CHAT_MCP_HEADER, CHAT_USERS_HEADER } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { WORKER_MODELS_PATH, workerStartOf, type WorkerStart } from '@metro-labs/core/worker-choice';
import { ApiError } from '@metro-labs/http/api-error';
import { agentsDir } from '../agents/files.js';
import { readMcpToken } from '../mcp-server/token.js';
import { gatewayUrl } from './relay.js';

const TIMEOUT_MS = 20_000;
const UNAVAILABLE = 'Metro cannot check the models of workers right now. Try again later.';
const RUNTIMES = ['agy', 'codex'];

export interface CatalogDeps {
  url: () => string | null;
  token: () => string | null;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

const LIVE: CatalogDeps = { url: () => gatewayUrl(), token: () => readMcpToken(agentsDir()) };

const refusalOf = (data: unknown): string | null => (isRecord(data) && isRecord(data.error) && typeof data.error.message === 'string' ? data.error.message : null);

async function ask(chat: string, by: string, body: Record<string, unknown>, deps: CatalogDeps): Promise<Record<string, unknown>> {
  const url = deps.url();
  const token = deps.token();
  if (url === null || token === null) throw new ApiError(UNAVAILABLE, 503);
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}`, [CHAT_MCP_HEADER]: chat, [CHAT_USERS_HEADER]: by };
  const res = await (deps.fetch ?? fetch)(`${url}${WORKER_MODELS_PATH}`, { method: 'POST', headers, body: JSON.stringify({ ...body, runtimes: RUNTIMES }), signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
  const data: unknown = await res.json();
  if (res.ok && isRecord(data)) return data;
  throw new ApiError([400, 403].includes(res.status) ? (refusalOf(data) ?? UNAVAILABLE) : UNAVAILABLE, 503);
}

export const workerOptions = (chat: string, by: string, query: string, offset: number, deps: CatalogDeps = LIVE): Promise<Record<string, unknown>> => ask(chat, by, { query, offset }, deps);

export async function workerStart(chat: string, by: string, choice: string, deps: CatalogDeps = LIVE): Promise<WorkerStart> {
  const start = workerStartOf(await ask(chat, by, { start: choice }, deps));
  if (start === null) throw new ApiError(UNAVAILABLE, 503);
  return start;
}
