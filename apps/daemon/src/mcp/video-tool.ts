import { isAbsolute } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { videoModel, type VideoModel } from '@metro-labs/core/approval-fields';
import { newId } from '@metro-labs/core/ids';
import { argsDigest } from '@metro-labs/http/args-digest';
import { isRecord } from '@metro-labs/core/is-record';
import type { ToolResult } from '@metro-labs/core/stations/types';
import { ApiError } from '@metro-labs/http/api-error';
import { readAsAgent } from '../agent-user/agent-fs.js';
import type { VideoJobs, VideoTarget } from '../gateway/video-jobs.js';
import { askOwner, videoChoice, type VideoOffer } from './channel-asks.js';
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

interface Quote {
  fingerprint: string;
  ticket: string;
  key: string;
  estimate: number | null;
  duration: number;
  resolution: string;
  audio: boolean | null;
  connection: string;
  requestHash: string;
  models: VideoModel[];
}

function approvalOf(args: Fields, quote: Quote) {
  const price = typeof quote.estimate === 'number' ? `About $${quote.estimate.toFixed(4)} USD` : 'Price unknown';
  return {
    estimated_cost: `${price}. The credit hold may be higher. OpenRouter video does not support zero data retention.`,
    ...args,
    duration: quote.duration,
    resolution: quote.resolution,
    generate_audio: quote.audio ?? undefined,
    openrouter_account: quote.connection,
    video_request: quote.fingerprint,
  };
}

function validPicker(data: Fields, model: unknown): boolean {
  if (typeof data.connection !== 'string' || typeof data.requestHash !== 'string') return false;
  if (typeof data.duration !== 'number' || typeof data.resolution !== 'string') return false;
  const { models } = data;
  return Array.isArray(models) && models.every(videoModel) && models.some((item) => item.id === model && item.estimate === data.estimate);
}

function isQuote(data: unknown, model: unknown): data is Quote {
  return isRecord(data) && typeof data.fingerprint === 'string' && typeof data.ticket === 'string' && typeof data.key === 'string'
    && (data.audio === null || typeof data.audio === 'boolean') && validPicker(data, model);
}

async function quote(using: VideoHost, target: VideoTarget, options: Fields, closest: boolean): Promise<Quote> {
  try {
    const data: unknown = await (await using.request(target, { action: 'quote', options: prepared(options), closest })).json();
    if (isQuote(data, options.model)) return data;
  } catch (err) {
    if (err instanceof ApiError) throw err;
  }
  throw new ApiError(UNAVAILABLE, 503);
}

function update(options: Fields, data: Quote, { audio, source, request }: Omit<VideoOffer['choice'], 'model'>) {
  return {
    args: approvalOf(options, data),
    choice: { model: String(options.model), audio, source, request },
    picker: { request, quote: newId(), models: data.models },
  };
}

function switchModel(using: VideoHost, target: VideoTarget, args: Fields, initial: VideoOffer['choice'], requestHash: string): VideoOffer['change'] {
  return async (model) => {
    const options = { ...args, model };
    const next = await quote(using, target, options, true);
    if (next.requestHash !== requestHash) throw new ApiError('The video inputs or account changed. Ask for a new video request.', 409);
    return update(options, next, initial);
  };
}

function verifiedTarget(using: VideoHost, stream: string, users: string[]): VideoTarget | null {
  const target = using.target(stream);
  return users.length === 1 && isDeepStrictEqual(target?.users, users) ? target : null;
}

async function run(using: VideoHost, stream: string, users: string[], raw: Fields): Promise<ToolResult> {
  const target = verifiedTarget(using, stream, users);
  if (target === null) return errResult(NO_CHAT);
  const { approval, ...args } = raw;
  const original = { ...VIDEO_DEFAULTS, ...args };
  const source = argsDigest(original);
  const chosen = videoChoice(target.chat, users, source, approval);
  const options = chosen === undefined ? original : { ...original, model: chosen.model, generate_audio: chosen.audio ?? undefined };
  const data = await quote(using, target, options, chosen !== undefined);
  if (!isDeepStrictEqual(using.target(stream), target)) return errResult(NO_CHAT);
  const audio = chosen === undefined ? data.audio : chosen.audio;
  const selected = update(options, data, { audio, source, request: chosen?.request ?? data.fingerprint });
  const change = switchModel(using, target, { ...original, generate_audio: audio ?? undefined }, selected.choice, data.requestHash);
  const wait = askOwner('generate_video', { kind: 'channel', station: 'OpenRouter', account: target.chat }, selected.args, approval, target.users, { ...selected, change });
  if (wait !== undefined) return waiting(wait, selected.choice.request);
  const id = using.enqueue(target, data.key, data.ticket);
  return ok(`Video ${id} queued with ${selected.choice.model}. ${pickedNote(selected.choice.model, original.model)}${settingsNote(data, options, audio)}Metro will post the MP4 or a failure in this chat. Do not submit it again or wait for it.`);
}

const pickedNote = (model: string, asked: unknown): string =>
  model === asked ? '' : `The person who asked chose this model on the approval card instead of ${String(asked)}. `;

function settingsNote({ duration, resolution, audio }: Quote, asked: Fields, askedAudio: boolean | null): string {
  if (duration === asked.duration && resolution === asked.resolution && audio === askedAudio) return '';
  const sound = audio === null ? '' : audio ? ' with audio' : ' without audio';
  return `It runs with the closest settings this model supports, as the card showed: ${String(duration)} s at ${resolution}${sound}. `;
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
