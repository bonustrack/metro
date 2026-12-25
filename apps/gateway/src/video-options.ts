import { oneLine, type VideoModel } from '@metro-labs/core/approval-fields';
import { isRecord } from '@metro-labs/core/is-record';
import { ApiError } from '@metro-labs/http/api-error';

type Fields = Record<string, unknown>;
const OPTIONS = new Set(['model', 'prompt', 'duration', 'resolution', 'aspect_ratio', 'generate_audio', 'seed', 'first_frame', 'last_frame']);
const FRAME = /^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/;
const PROMPT_MAX = 16_000;
const FRAME_MAX = 5_000_024;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

function check(value: unknown, supported: unknown, name: string): void {
  const choices = list(supported).filter((v) => typeof v === 'string' || (typeof v === 'number' && v > 0));
  if (!choices.includes(value)) throw new ApiError(`Choose a supported ${name}: ${choices.join(', ') || 'none listed'}.`, 400);
}

function framesOf(input: Fields) {
  const frames = ['first_frame', 'last_frame'].flatMap((frame_type) => {
    const url = input[frame_type];
    if (url === undefined) return [];
    if (typeof url !== 'string' || url.length > FRAME_MAX || !FRAME.test(url)) throw new ApiError(`Use a PNG, JPEG or WebP image for ${frame_type}.`, 400);
    return [{ type: 'image_url', frame_type, image_url: { url } }];
  });
  return frames;
}

function supportsGeneration(model: Fields, images: boolean): void {
  const tasks = list(model.supported_tasks);
  if (tasks.length > 0 && !tasks.includes('generate')) throw new ApiError('This model does not support video generation.', 400);
  const inputs = list(model.input_modalities);
  const accepts = (type: string) => inputs.some((item) => isRecord(item) && item.type === type);
  if (inputs.length > 0 && (!accepts('text') || (images && !accepts('image')))) throw new ApiError('This model does not support these inputs.', 400);
}

function supports(model: Fields, frames: ReturnType<typeof framesOf>): void {
  supportsGeneration(model, frames.length > 0);
  for (const { frame_type } of frames) {
    if (!list(model.supported_frame_images).includes(frame_type)) throw new ApiError(`This model does not accept ${frame_type}.`, 400);
  }
  for (const required of list(model.required_input_modalities)) {
    if (required === 'image' && frames.length === 0) throw new ApiError('This model needs a frame image.', 400);
    if (required !== 'image' && required !== 'text') throw new ApiError('This model requires inputs other than text or frame images.', 400);
  }
}

const validDuration = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function baseOptions(input: Fields, model: Fields) {
  const { prompt, duration, resolution, aspect_ratio } = input;
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > PROMPT_MAX) throw new ApiError('Give a video prompt of 1 to 16,000 characters.', 400);
  if (!validDuration(duration)) throw new ApiError('Give a positive whole duration in seconds.', 400);
  if (typeof resolution !== 'string' || !/^\d{1,5}[kp]$/i.test(resolution)) throw new ApiError('Give a resolution like 720p.', 400);
  if (typeof aspect_ratio !== 'string' || !/^\d{1,4}:\d{1,4}$/.test(aspect_ratio)) throw new ApiError('Give an aspect ratio like 16:9.', 400);
  check(duration, model.supported_durations, 'duration in seconds');
  check(resolution, model.supported_resolutions, 'resolution');
  check(aspect_ratio, model.supported_aspect_ratios, 'aspect ratio');
  return { prompt, duration, resolution, aspect_ratio };
}

function audioToggle(model: Fields): boolean {
  const video = list(model.output_modalities).find((entry) => isRecord(entry) && entry.type === 'video');
  const toggle = isRecord(video) && isRecord(video.supported_parameters) ? video.supported_parameters.generate_audio : null;
  return isRecord(toggle) && toggle.type === 'boolean';
}

function audioOf(requested: unknown, model: Fields) {
  if (requested !== undefined && typeof requested !== 'boolean') throw new ApiError('Give generate_audio as true or false.', 400);
  if (audioToggle(model)) return { audio: requested ?? false, selectable: true };
  const audio = typeof model.generate_audio === 'boolean' ? model.generate_audio : null;
  if (requested !== undefined && requested !== audio) throw new ApiError('This model does not let you change the audio setting.', 400);
  return { audio, selectable: false };
}

function extras(input: Fields, model: Fields, frames: ReturnType<typeof framesOf>) {
  const { seed } = input;
  if (seed !== undefined && (!Number.isSafeInteger(seed) || model.seed !== true)) throw new ApiError('Only give an integer seed on a model that supports it.', 400);
  supports(model, frames);
  return { ...(seed === undefined ? {} : { seed }), ...(frames.length === 0 ? {} : { frame_images: frames }) };
}

function pixels(model: Fields, resolution: string, ratio: string): number | null {
  const sizes = list(model.supported_sizes);
  const ratios = list(model.supported_aspect_ratios);
  const resolutions = list(model.supported_resolutions);
  if (sizes.length !== ratios.length * resolutions.length) return null;
  const size = sizes[resolutions.indexOf(resolution) * ratios.length + ratios.indexOf(ratio)];
  if (typeof size !== 'string' || !/^\d+x\d+$/.test(size)) return null;
  const [w = 0, h = 0] = size.split('x').map(Number);
  const [x = 0, y = 0] = ratio.split(':').map(Number);
  return w * y === h * x && w * h > 0 ? w * h : null;
}

function priceOf(skus: Fields, names: string[]): number | null {
  const sku = names.find((name) => Object.hasOwn(skus, name));
  if (sku === undefined) return null;
  const rate = Number(skus[sku]);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

function estimate(model: Fields, options: ReturnType<typeof baseOptions>, audio: boolean | null): number | null {
  const skus = model.pricing_skus;
  if (!isRecord(skus)) return null;
  const { duration, resolution, aspect_ratio } = options;
  const res = `_${resolution.toLowerCase()}`;
  const sound = audio === false ? '_without_audio' : '_with_audio';
  const rate = (unit: string) => priceOf(skus, audio === null ? [unit + res, unit] : [unit + sound + res, unit + res + sound, unit + res, unit + sound, unit]);
  const seconds = rate('duration_seconds');
  if (seconds !== null) return seconds * duration;
  if (typeof model.id !== 'string' || !model.id.startsWith('bytedance/seedance-')) return null;
  const tokens = rate('video_tokens');
  const area = pixels(model, resolution, aspect_ratio);
  return tokens === null || area === null ? null : (area * 24 * duration / 1024) * tokens;
}

const modelId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._/:-]{0,255}$/.test(value);

function forModel(input: Fields, model: Fields, frames: ReturnType<typeof framesOf>) {
  const base = baseOptions(input, model);
  const { audio, selectable } = audioOf(input.generate_audio, model);
  const body = { model: model.id, ...base, ...(selectable ? { generate_audio: audio } : {}), ...extras(input, model, frames) };
  return { body, audio, estimate: estimate(model, base, audio) };
}

function choices(input: Fields, models: Fields[], frames: ReturnType<typeof framesOf>, audio: boolean | null): VideoModel[] {
  const options = { ...input, generate_audio: audio ?? undefined };
  return models.flatMap((model) => {
    const id = model.id;
    if (!modelId(id)) return [];
    try {
      const candidate = forModel(options, model, frames);
      const name = typeof model.name === 'string' ? oneLine(model.name).trim().slice(0, 256) : '';
      return candidate.audio === audio ? [{ id, name: name || id, estimate: candidate.estimate }] : [];
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) return [];
      throw err;
    }
  });
}

export function videoOptions(input: Fields, catalogue: unknown) {
  if (Object.keys(input).some((key) => !OPTIONS.has(key))) throw new ApiError('Unsupported video option. Only text and first or last frame images are supported.', 400);
  if (!isRecord(catalogue) || !Array.isArray(catalogue.data)) throw new ApiError('OpenRouter did not return a video model list.', 503);
  const models = list(catalogue.data).filter(isRecord);
  const model = models.find((entry) => entry.id === input.model);
  if (model === undefined || !modelId(input.model)) throw new ApiError('Unknown video model. Choose a model from the OpenRouter video catalog.', 400);
  const frames = framesOf(input);
  const selected = forModel(input, model, frames);
  return { ...selected, models: choices(input, models, frames, selected.audio) };
}
