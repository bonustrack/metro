import { isRecord } from '@metro-labs/core/is-record';

const TTL_BETA = 'extended-cache-ttl-';

export const withoutTtlBeta = (betas: string[]): string[] => betas.filter((beta) => !beta.startsWith(TTL_BETA));

function plainControl(block: unknown): unknown {
  if (!isRecord(block) || !isRecord(block.cache_control) || !Object.hasOwn(block.cache_control, 'ttl')) return block;
  const control = Object.fromEntries(Object.entries(block.cache_control).filter(([key]) => key !== 'ttl'));
  return { ...block, cache_control: control };
}

function plainList(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  const out: unknown[] = value.map(plainControl);
  return out.some((block, at) => block !== value[at]) ? out : value;
}

function plainMessage(message: unknown): unknown {
  if (!isRecord(message)) return message;
  const content = plainList(message.content);
  return content === message.content ? message : { ...message, content };
}

export function withoutMessageTtl(body: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(body.messages)) return body;
  const listed: unknown[] = body.messages;
  const messages = listed.map(plainMessage);
  return messages.some((message, at) => message !== listed[at]) ? { ...body, messages } : body;
}

export function withoutCacheTtl(body: Record<string, unknown>): Record<string, unknown> {
  const out = withoutMessageTtl(body);
  const lists = ['tools', 'system'].filter((key) => plainList(body[key]) !== body[key]);
  return lists.length === 0 ? out : { ...out, ...Object.fromEntries(lists.map((key) => [key, plainList(body[key])])) };
}
