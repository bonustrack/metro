import type { ServerResponse } from 'node:http';
import { isRecord } from '@metro-labs/core/is-record';
import { currentAttempt } from './attempts.js';
import { SseParser, type Usage } from './frames.js';
import type { Watch } from './forward.js';

type Item = Record<string, unknown>;

function objectOf(text: string): Item | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const num = (value: unknown): number => (typeof value === 'number' ? value : 0);

function geminiUsage(meta: Item): Usage {
  const cached = num(meta.cachedContentTokenCount);
  return {
    input_tokens: Math.max(0, num(meta.promptTokenCount) - cached),
    output_tokens: num(meta.candidatesTokenCount) + num(meta.thoughtsTokenCount),
    cache_read_input_tokens: cached,
  };
}

export class GeminiApiAnswer {
  private readonly parser = new SseParser();
  private usage: Item | null = null;

  stream(text: string): string {
    currentAttempt()?.firstByte();
    return this.parser
      .push(text)
      .filter((raw) => raw.data !== '')
      .map((raw) => `data: ${this.inner(raw.data)}\n\n`)
      .join('');
  }

  whole(text: string): string {
    currentAttempt()?.firstByte();
    return this.inner(text);
  }

  done(): void {
    if (this.usage === null) return;
    const usage = geminiUsage(this.usage);
    currentAttempt()?.counted({ input: usage.input_tokens, output: usage.output_tokens, cacheRead: usage.cache_read_input_tokens, cacheWrite5m: 0, cacheWrite1h: 0 }, null);
    this.usage = null;
  }

  private inner(data: string): string {
    const parsed = objectOf(data);
    if (parsed === null) return data;
    const response = isRecord(parsed.response) ? parsed.response : null;
    const usage = (response ?? parsed).usageMetadata;
    if (isRecord(usage)) this.usage = usage;
    return response === null ? data : JSON.stringify(response);
  }
}

export async function relayUnwrapped(upstream: Response, res: ServerResponse, watch: Watch, answer: GeminiApiAnswer): Promise<void> {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  const reader = upstream.body?.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const read = await reader?.read();
      if (read === undefined || read.done) break;
      watch.touch();
      const out = answer.stream(decoder.decode(read.value, { stream: true }));
      if (out !== '') res.write(out);
    }
  } catch (err) {
    if (!watch.idle()) throw err;
  } finally {
    watch.stop();
    res.end();
    answer.done();
  }
}
