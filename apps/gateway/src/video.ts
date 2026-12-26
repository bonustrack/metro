import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { CHAT_MCP_HEADER, CHAT_USERS_HEADER } from '@metro-labs/core/chat';
import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';
import { argsDigest } from '@metro-labs/http/args-digest';
import { chatUsersOfHeader } from '@metro-labs/http/mcp-server-protocol';
import { openSecret, sealSecret } from '@metro-labs/connectors/secrets';
import { connectionsOf } from '@metro-labs/connectors/db/models';
import { recordModelCalls } from '@metro-labs/connectors/db/model-calls';
import { agentConnection } from '@metro-labs/connectors/model-agent';
import { GatewayError, parseJson, readBody } from '@metro-labs/inference/forward';
import type { Caller } from './callers.js';
import type { SetupDeps } from './setups.js';
import { videoOptions } from './video-options.js';
import { submitRefusal } from './video-refusal.js';

export const VIDEO_PATH = '/v1/video';
export type VideoDeps = Pick<SetupDeps, 'db' | 'key' | 'fetch' | 'now'>;
const VIDEOS = 'https://openrouter.ai/api/v1/videos';
const SUBMIT_WINDOW = 23 * 60 * 60_000;
const HTTP_TIMEOUT = 90_000;
const NO_ACCESS = 'Video generation requires a Metro chat and Gateway access for everyone asking.';
const ZDR = 'Video is not eligible for zero data retention. A separate non-ZDR OpenRouter connection is needed.';
const JOB_ID = /^[a-zA-Z0-9_-]{1,256}$/;
const unknownJob = (): ApiError => new ApiError('No such video job for this agent and chat.', 404);

type Fields = Record<string, unknown>;
interface Context {
  deps: VideoDeps;
  owner: string;
  agent: string;
  chat: string;
  scope: string;
}

interface Account {
  id: string;
  revision: number;
  apiKey: string;
  label: string;
}

function matches(job: Fields | undefined, account: { id: string; revision: number }): boolean {
  return job === undefined || (account.id === job.connection && account.revision === job.revision);
}

async function accountOf({ deps, owner }: Context, job?: Fields): Promise<Account> {
  const rows = await connectionsOf(deps.db(), owner, 'openrouter');
  if (rows.length === 0) throw new ApiError('Video generation needs an OpenRouter connection.', 409);
  if (rows.every((row) => row.zdr)) throw new ApiError(ZDR, 403);
  for (const row of rows) {
    if (row.zdr || !matches(job, row)) continue;
    const { credential } = agentConnection(deps.key, row);
    if (credential !== null && 'apiKey' in credential && credential.apiKey !== '') return { id: row.id, revision: row.revision, label: row.label, apiKey: credential.apiKey };
  }
  throw new ApiError('The non-ZDR OpenRouter connection is not available or has changed. Metro will not switch accounts.', 403);
}

async function request(ctx: Context, account: Account, url: string, job?: Fields): Promise<Response> {
  const headers = new Headers({ authorization: `Bearer ${account.apiKey}` });
  if (job !== undefined) {
    headers.set('Content-Type', 'application/json');
    headers.set('Idempotency-Key', String(job.key));
  }
  const response = await ctx.deps.fetch(url, {
    headers, redirect: 'error', signal: AbortSignal.timeout(HTTP_TIMEOUT),
    ...(job === undefined ? {} : { method: 'POST', body: JSON.stringify(job.body) }),
  });
  if (response.ok) return response;
  const { status } = response;
  const refused = job === undefined ? `OpenRouter refused the video request (HTTP ${String(status)}).` : await submitRefusal(response, account.label);
  if (!response.bodyUsed) await response.body?.cancel();
  throw new ApiError(refused, status >= 500 || [408, 409, 429].includes(status) ? 503 : 400);
}

function seal(ctx: Context, stage: string, data: Fields): string {
  return sealSecret(ctx.deps.key, ctx.owner, `${ctx.scope}\n${stage}`, data, 'video');
}

function open(ctx: Context, stage: string, ticket: unknown): Fields {
  if (typeof ticket !== 'string') throw unknownJob();
  try {
    const value = openSecret(ctx.deps.key, ctx.owner, `${ctx.scope}\n${stage}`, ticket, 'video');
    if (isRecord(value)) return value;
  } catch {
    throw unknownJob();
  }
  throw unknownJob();
}

async function quote(ctx: Context, { options, closest }: Fields) {
  if (!isRecord(options)) throw new ApiError('Give the video options.', 400);
  const account = await accountOf(ctx);
  const catalogue = await request(ctx, account, `${VIDEOS}/models`);
  const { body, audio, estimate, models } = videoOptions(options, await catalogue.json(), typeof closest === 'boolean' ? closest : undefined);
  const binding = { connection: account.id, revision: account.revision };
  const { model, duration, resolution, generate_audio, ...fixed } = body;
  const connection = `${account.label} (${account.id})`;
  const requestHash = argsDigest({ ...binding, label: account.label, fixed, scope: ctx.scope, owner: ctx.owner });
  const fingerprint = argsDigest({ requestHash, model, duration, resolution, generate_audio, audio, estimate });
  const key = randomUUID();
  const ticket = seal(ctx, 'submit', { ...binding, key, body, at: ctx.deps.now(), id: newId() });
  return { ticket, key, fingerprint, estimate, duration, resolution, audio, models, connection, requestHash };
}

async function submit(ctx: Context, ticket: unknown) {
  const job = open(ctx, 'submit', ticket);
  const { id, body, connection, revision, at } = job;
  if (!isRecord(body) || typeof at !== 'number' || ctx.deps.now() - at >= SUBMIT_WINDOW) throw new ApiError('The safe submission window has closed. The outcome may be unknown. Do not resubmit.', 410);
  const account = await accountOf(ctx, job);
  const response = await request(ctx, account, VIDEOS, job);
  const receipt: unknown = await response.json();
  if (response.status !== 202 || !isRecord(receipt) || typeof receipt.id !== 'string' || !JOB_ID.test(receipt.id)) throw new ApiError('OpenRouter did not confirm the job ID.', 503);
  const jobId = receipt.id;
  return { jobId, ticket: seal(ctx, 'poll', { id, connection, revision, at, jobId, model: body.model }) };
}

async function record(ctx: Context, job: Fields, account: Account, cost: number | null, done: boolean): Promise<void> {
  const at = Number(job.at);
  await recordModelCalls(ctx.deps.db(), [{
    id: String(job.id), owner: ctx.owner, agent: ctx.agent, userId: null, origin: 'box', token: null,
    lane: 'main', kind: 'video', connection: account.id, provider: 'openrouter', model: String(job.model),
    attempt: 1, outcome: done ? 'ok' : 'error', status: 200, inputTokens: 0, outputTokens: 0,
    cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, costMicros: cost === null ? null : Math.round(cost * 1_000_000),
    at, ms: Math.max(0, ctx.deps.now() - at), firstTokenMs: null, effort: null, held: null, chat: ctx.chat, worker: null, parent: null,
  }]);
}

function videoCost(data: Fields): number | null {
  const raw = isRecord(data.usage) ? data.usage.cost : null;
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
}

function downloadLink(data: Fields, url: string): string {
  const link: unknown = Array.isArray(data.unsigned_urls) ? data.unsigned_urls[0] : null;
  if (typeof link !== 'string' || link.split('?')[0] !== `${url}/content`) throw new ApiError('No authenticated OpenRouter download for this job.', 400);
  return link;
}

async function status(ctx: Context, ticket: unknown) {
  const job = open(ctx, 'poll', ticket);
  const account = await accountOf(ctx, job);
  const url = `${VIDEOS}/${String(job.jobId)}`;
  const data: unknown = await (await request(ctx, account, url)).json();
  if (!isRecord(data) || data.id !== job.jobId) throw new ApiError('OpenRouter did not confirm the job status.', 503);
  const state = data.status;
  if (state === 'pending' || state === 'in_progress') return { state };
  if (state !== 'completed' && state !== 'failed' && state !== 'expired' && state !== 'cancelled') throw new ApiError('Unknown video status.', 503);
  const cost = videoCost(data);
  await record(ctx, job, account, cost, state === 'completed');
  if (state !== 'completed') return { state, cost };
  const link = downloadLink(data, url);
  return { state, cost, ticket: seal(ctx, 'download', { ...job, link }) };
}

async function download(ctx: Context, ticket: unknown, res: ServerResponse): Promise<void> {
  const job = open(ctx, 'download', ticket);
  const response = await request(ctx, await accountOf(ctx, job), String(job.link));
  const mime = response.headers.get('content-type')?.split(';')[0];
  if (response.status !== 200 || (mime !== 'video/mp4' && mime !== 'application/octet-stream') || response.body === null) {
    await response.body?.cancel();
    throw new ApiError('OpenRouter did not return an MP4.', 503);
  }
  res.writeHead(200, { 'content-type': 'video/mp4', 'cache-control': 'no-store' });
  await pipeline(Readable.from(response.body), res);
}

async function act(ctx: Context, input: Fields) {
  if (input.action === 'quote') return quote(ctx, input);
  if (input.action === 'submit') return submit(ctx, input.ticket);
  if (input.action === 'status') return status(ctx, input.ticket);
  throw new ApiError('Unknown video action.', 400);
}

function reply(res: ServerResponse, code: number, data: unknown): void {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

function failed(res: ServerResponse, err: unknown): void {
  if (res.headersSent) res.destroy();
  else if (err instanceof ApiError || err instanceof GatewayError) reply(res, err.status, { error: err.message });
  else reply(res, 503, { error: 'The video service is temporarily unavailable.' });
}

export async function serveVideo(req: IncomingMessage, res: ServerResponse, caller: Caller, deps: VideoDeps, allowed: () => Promise<boolean>): Promise<void> {
  try {
    const chat = parseId(req.headers[CHAT_MCP_HEADER]);
    const users = chatUsersOfHeader(req.headers[CHAT_USERS_HEADER]);
    const { owner, agent } = caller;
    if (req.method !== 'POST' || chat === null || agent === null || users.length === 0 || !(await allowed())) {
      req.resume();
      throw new ApiError(NO_ACCESS, 403);
    }
    const scope = [agent, chat, ...users.sort()].join('\n');
    const ctx = { deps, owner, agent, chat, scope };
    const input = parseJson(await readBody(req));
    if (input.action === 'download') await download(ctx, input.ticket, res);
    else reply(res, 200, await act(ctx, input));
  } catch (err) {
    failed(res, err);
  }
}
