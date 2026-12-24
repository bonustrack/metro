import { ApiError } from '@metro-labs/http/api-error';
import type { ModelConnectionRow } from './db/models.js';
import { refreshModelConnection, tokenStale } from './model-refresh.js';
import { modelDetailOf, openModelSecret, type CodexSecret, type GeminiSecret, type ModelSecret } from './model-secret.js';
import type { ModelRefreshDeps } from './model-refresh.js';
import type { ListCache } from './list-cache.js';
import { learnCodexVersion } from './codex-version.js';
import type { ListedModel } from './model-lists.js';
import { fingerprint } from './list-cache.js';
import { anthropicModels, bedrockModels, codexModels, geminiModels, openrouterModels, subscriptionModels } from './provider-lists.js';
import { routewayModels } from './model-lists.js';

interface ModelsDeps extends ModelRefreshDeps {
  lists: ListCache;
}

const signedOut = (name: string): ApiError => new ApiError(`This ${name} connection is signed out. Sign in again on the Gateway page.`, 400);

async function freshSecret(deps: ModelsDeps, key: Buffer, row: ModelConnectionRow): Promise<ModelSecret | null> {
  const current = tokenStale(key, row, deps.now()) ? await refreshModelConnection(deps, row.owner, row.id) : row;
  return modelDetailOf(current.detail).signedOut === true ? null : openModelSecret(key, current);
}

async function freshCodex(deps: ModelsDeps, key: Buffer, row: ModelConnectionRow): Promise<CodexSecret> {
  const secret = await freshSecret(deps, key, row);
  if (secret?.kind !== 'codex') throw signedOut('Codex');
  return secret;
}

async function freshGemini(deps: ModelsDeps, key: Buffer, row: ModelConnectionRow): Promise<GeminiSecret> {
  const secret = await freshSecret(deps, key, row);
  if (secret?.kind !== 'gemini') throw signedOut('Gemini');
  return secret;
}

async function geminiList(deps: ModelsDeps, key: Buffer, row: ModelConnectionRow): Promise<ListedModel[]> {
  const secret = await freshGemini(deps, key, row);
  return deps.lists.get(`gemini:${row.id}:${fingerprint(secret.project)}`, () => geminiModels(secret, deps.fetch));
}

async function codexList(deps: ModelsDeps, key: Buffer, row: ModelConnectionRow): Promise<ListedModel[]> {
  const secret = await freshCodex(deps, key, row);
  const version = secret.method === 'code' ? await learnCodexVersion(deps.fetch, deps.now()) : '';
  const who = secret.method === 'code' ? (secret.accountId ?? '') : (secret.clientId ?? '');
  return deps.lists.get(`codex:${row.id}:${secret.method}:${fingerprint(who)}:${version}`, () => codexModels(secret, version, deps.fetch));
}

async function anthropicList(deps: ModelsDeps, row: ModelConnectionRow, secret: ModelSecret | null): Promise<ListedModel[]> {
  if (secret?.kind === 'claude') {
    const token = secret.token;
    return deps.lists.get(`claude:${row.id}:${fingerprint(token)}`, () => subscriptionModels(token, deps.fetch));
  }
  if (secret?.kind !== 'key') throw new ApiError('Anthropic needs an API key or a Claude subscription token before its models can be listed.', 400);
  const apiKey = secret.apiKey;
  return deps.lists.get(`anthropic:${row.id}:${fingerprint(apiKey)}`, () => anthropicModels(apiKey, deps.fetch));
}

async function keyedList(deps: ModelsDeps, key: Buffer, row: ModelConnectionRow): Promise<ListedModel[]> {
  const secret = openModelSecret(key, row);
  if (row.provider === 'anthropic') return anthropicList(deps, row, secret);
  if (secret?.kind !== 'key' || row.region === '') throw new ApiError('Bedrock needs an API key and a region before its models can be listed.', 400);
  const apiKey = secret.apiKey;
  return deps.lists.get(`bedrock:${row.id}:${fingerprint(apiKey, row.region)}`, () => bedrockModels(apiKey, row.region, deps.fetch));
}

export function connectionModels(deps: ModelsDeps, row: ModelConnectionRow): Promise<ListedModel[]> {
  const { key } = deps;
  if (row.provider === 'openrouter') return deps.lists.get('openrouter', () => openrouterModels(deps.fetch));
  if (row.provider === 'routeway') return deps.lists.get('routeway', () => routewayModels(deps.fetch));
  if (row.provider === 'codex') return codexList(deps, key, row);
  if (row.provider === 'gemini') return geminiList(deps, key, row);
  return keyedList(deps, key, row);
}
