import { isAbsolute } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isRecord } from '@metro-labs/core/is-record';
import type { ToolResult } from '@metro-labs/core/stations/types';
import { ApiError } from '@metro-labs/http/api-error';
import { readAsAgent } from '../agent-user/agent-fs.js';
import type { VideoJobs, VideoTarget } from '../gateway/video-jobs.js';
import { askOwner } from './channel-asks.js';
import { errResult, ok } from './ctx.js';
import { VIDEO_DEFAULTS } from './tool-schemas.js';

const FRAME_MAX = 3_750_000;
const NO_CHAT = 'Video generation needs an active metro.box chat with a single verified organization member asking.';
const UNAVAILABLE = 'Metro could not prepare this video. Check the Gateway and try again.';

type Fields = Record<string, unknown>;
interface VideoHost {
  target: (stream: string) => VideoTarget | null;
  request: (target: VideoTarget, body: Fields) => Promise<Response>;
  enqueue: VideoJobs['enqueue'];
}

let host: VideoHost | null = null;

export function setVideoHost(next: VideoHost | null): void {
  host = next;
}

function frame(path: unknown): string {
  if (typeof path !== 'string' || !isAbsolute(path) || path.length > 4096 || /[\0\r\n]/.test(path)) throw new ApiError('Use an absolute local path for each frame.', 400);
  const bytes = readAsAgent(path, FRAME_MAX + 1);
  if (bytes === null || bytes.length > FRAME_MAX) throw new ApiError('Each frame must be a readable file up to 3.75 MB.', 400);
  return `data:image/${imageType(bytes)};base64,${bytes.toString('base64')}`;
}

function imageType(bytes: Buffer): string {
  const signature = bytes.subarray(0, 8).toString('hex');
  let type: string;
  if (signature === '89504e470d0a1a0a') type = 'png';
  else if (signature.startsWith('ffd8ff')) type = 'jpeg';
  else if (signature.startsWith('52494646') && bytes.toString('ascii', 8, 12) === 'WEBP') type = 'webp';
  else throw new ApiError('Use a PNG, JPEG or WebP frame.', 400);
  return type;
}

function prepared(args: Fields): Fields {
  const options = { ...args };
  for (const key of ['first_frame', 'last_frame']) if (options[key] !== undefined) options[key] = frame(options[key]);
  return options;
}

function approvalOf(args: Fields, quote: Fields) {
  const price = typeof quote.estimate === 'number' ? `About $${quote.estimate.toFixed(4)} USD` : 'Unknown price';
  return {
    estimated_cost: `${price}. The credit hold may be higher. OpenRouter video does not support zero data retention.`,
    ...args,
    ...(typeof quote.audio === 'boolean' ? { generate_audio: quote.audio } : {}),
    video_request: quote.fingerprint,
  };
}

function isQuote(data: unknown): data is Fields & { fingerprint: string; ticket: string; key: string } {
  return isRecord(data) && typeof data.fingerprint === 'string' && typeof data.ticket === 'string' && typeof data.key === 'string';
}

async function run(using: VideoHost, stream: string, users: string[], raw: Fields): Promise<ToolResult> {
  const target = using.target(stream);
  if (target === null || users.length !== 1 || target.users.length !== 1 || target.users[0] !== users[0]) return errResult(NO_CHAT);
  const { approval, ...args } = raw;
  const options = { ...VIDEO_DEFAULTS, ...args };
  const data: unknown = await (await using.request(target, { action: 'quote', options: prepared(options) })).json();
  if (!isQuote(data)) return errResult(UNAVAILABLE);
  if (!isDeepStrictEqual(using.target(stream), target)) return errResult(NO_CHAT);
  const wait = askOwner('generate_video', { kind: 'channel', station: 'OpenRouter', account: target.chat }, approvalOf(options, data), approval, target.users);
  if (wait !== undefined) return waiting(wait, data.fingerprint);
  const id = using.enqueue(target, data.key, data.ticket);
  return ok(`Video ${id} queued. Metro will post the MP4 or a failure in this chat. Do not submit it again or wait for it.`);
}

function waiting(wait: ToolResult, fingerprint: string): ToolResult {
  const answer = wait.content[0]?.text ?? '';
  return answer.startsWith('needs_approval:') ? errResult(`${answer} Video request: ${fingerprint}`) : wait;
}

export async function generateVideo(raw: Fields, stream: string | undefined, users: string[]): Promise<ToolResult> {
  if (host === null || stream === undefined) return errResult(NO_CHAT);
  try {
    return await run(host, stream, users, raw);
  } catch (err) {
    return errResult(err instanceof ApiError ? err.message : UNAVAILABLE);
  }
}
