import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';

const BODY_MAX = 16 * 1024;
const SOURCE = /^openrouter_[a-z_]{1,60}$/;
const SECONDS = /^\d{1,5}$/;
const IN_FLIGHT = 'openrouter_in_flight_budget';

type Reason = (label: string, wait: string) => string;

const LIMITS: Record<string, Reason> = {
  openrouter_credits: (label) => `the credits of the OpenRouter account behind the connection "${label}" do not cover the estimated cost of this video. Add credits on OpenRouter, or ask for a shorter or lower-resolution video.`,
  openrouter_key_limit: (label) => `the API key of the connection "${label}" has reached its credit limit. Raise the key's limit on OpenRouter, then ask again.`,
  [IN_FLIGHT]: (label, wait) => `running or recent requests are using the spending budget of the OpenRouter account behind the connection "${label}". Wait ${wait === '' ? 'a few minutes' : `at least ${wait} seconds`}, then ask again. Adding credits on OpenRouter raises this budget.`,
};

const REASONS: Record<number, Reason> = {
  401: (label) => `the API key of the connection "${label}" is invalid or revoked. Update it on the Gateway page, then ask again.`,
  402: (label) => `the OpenRouter account behind the connection "${label}" or its API key does not have enough credits or has reached a limit. Add credits or raise the key's limit on OpenRouter, then ask again.`,
  403: (label) => `the connection "${label}" may not make this video, has reached a spending limit on OpenRouter, or moderation flagged the prompt.`,
};

async function boundedJson(response: Response): Promise<unknown> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > BODY_MAX) return null;
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function limitSource(response: Response): Promise<string> {
  try {
    const body = await boundedJson(response);
    const error = isRecord(body) ? body.error : null;
    const metadata = isRecord(error) ? error.metadata : null;
    const source = isRecord(metadata) ? metadata.limit_source : null;
    return typeof source === 'string' && SOURCE.test(source) ? source : '';
  } catch {
    return '';
  }
}

export async function submitRefusal(response: Response, label: string): Promise<string> {
  const { status } = response;
  const source = await limitSource(response);
  const header = response.headers.get('retry-after') ?? '';
  const wait = SECONDS.test(header) ? header : '';
  log.warn({ status, limitSource: source, retryAfter: wait, connection: label }, 'gateway: OpenRouter refused a video submit');
  const limit = LIMITS[source === '' && status === 402 && wait !== '' ? IN_FLIGHT : source];
  const general = REASONS[status];
  const refused = `OpenRouter refused the video request (HTTP ${String(status)})`;
  return general === undefined ? `${refused}.` : `${refused}: ${(limit ?? general)(label, wait)}`;
}
