import { isRecord } from '@metro-labs/core/is-record';
import { stringOf } from '@metro-labs/http/api-http';
import { currentAttempt } from './attempts.js';
import { overLimit, type OverLimit } from './codex-limits.js';
import { responseUsage } from './codex-stream.js';
import { noteFailure, type FailureSite } from './failures.js';
import { parseEvent, SseParser } from './frames.js';

type Item = Record<string, unknown>;

const NOT_COMPLETED = 'gateway: Codex did not complete the response';
const WHOLE_MAX = 16 * 1024 * 1024;

const responseOf = (data: Item): Item => (isRecord(data.response) ? data.response : {});
const reasonOf = (response: Item): string => (isRecord(response.incomplete_details) ? stringOf(response.incomplete_details.reason) : '');

function objectOf(text: string): Item | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export class ResponsesTally {
  private readonly parser = new SseParser();
  private whole = '';
  private settled = false;
  private over: OverLimit | null = null;
  private readonly handlers: Record<string, (data: Item) => void> = {
    'response.completed': (d) => {
      this.counted(responseOf(d));
      currentAttempt()?.completed();
    },
    'response.incomplete': (d) => {
      this.incomplete(responseOf(d));
      currentAttempt()?.completed();
    },
    'response.failed': (d) => {
      this.failed(responseOf(d).error);
    },
    error: (d) => {
      this.failed(isRecord(d.error) ? d.error : d);
    },
  };

  constructor(
    private readonly site: FailureSite,
    private readonly streaming: boolean,
    private readonly cancelled: () => boolean,
  ) {}

  get overLimit(): OverLimit | null {
    return this.over;
  }

  feed(text: string): void {
    currentAttempt()?.firstByte();
    if (!this.streaming) {
      if (this.whole.length < WHOLE_MAX) this.whole += text;
      return;
    }
    for (const raw of this.parser.push(text)) {
      const parsed = parseEvent(raw);
      if (parsed !== null) this.handlers[parsed.event]?.(parsed.data);
    }
  }

  done(): void {
    if (!this.streaming) {
      this.counted(objectOf(this.whole) ?? {});
      this.whole = '';
    }
    if (this.settled || this.cancelled()) return;
    this.settled = true;
    noteFailure(this.site, { code: 'stream_cut', message: '' }, 'gateway: Codex ended its stream before the response completed');
  }

  private counted(response: Item): void {
    this.settled = true;
    if (!isRecord(response.usage)) return;
    const usage = responseUsage(response);
    const tokens = { input: usage.input_tokens, output: usage.output_tokens, cacheRead: usage.cache_read_input_tokens, cacheWrite5m: usage.cache_creation_input_tokens ?? 0, cacheWrite1h: 0 };
    currentAttempt()?.counted(tokens, null);
  }

  private incomplete(response: Item): void {
    this.counted(response);
    const reason = reasonOf(response);
    if (reason !== 'max_output_tokens') noteFailure(this.site, { code: reason, message: `Codex left the response incomplete (${reason || 'no reason given'})` }, NOT_COMPLETED);
  }

  private failed(raw: unknown): void {
    this.settled = true;
    const error = isRecord(raw) ? raw : {};
    this.over = overLimit(error, null);
    noteFailure(this.site, { code: stringOf(error.code) || stringOf(error.type), message: stringOf(error.message) }, NOT_COMPLETED);
  }
}
