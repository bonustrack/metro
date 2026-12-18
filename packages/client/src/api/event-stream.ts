export interface StreamMessage {
  event: string;
  data: string;
  id: string | null;
}

export class StreamUnavailableError extends Error {
  constructor() {
    super('This answer is not an event stream.');
  }
}

export class StreamIdleError extends Error {
  constructor() {
    super('The event stream went quiet.');
  }
}

export class EventStreamParser {
  private rest = '';
  private data: string[] = [];
  private event = '';
  private lastId: string | null = null;
  private afterCr = false;

  push(text: string): StreamMessage[] {
    const out: StreamMessage[] = [];
    if (text === '') return out;
    this.rest += this.afterCr && text.startsWith('\n') ? text.slice(1) : text;
    this.afterCr = false;
    let start = 0;
    for (const end of this.rest.matchAll(/\r\n|\r|\n/g)) {
      this.line(this.rest.slice(start, end.index), out);
      start = end.index + end[0].length;
      this.afterCr = end[0] === '\r' && start === this.rest.length;
    }
    this.rest = this.rest.slice(start);
    return out;
  }

  private line(line: string, out: StreamMessage[]): void {
    if (line === '') {
      this.dispatch(out);
      return;
    }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const name = colon === -1 ? line : line.slice(0, colon);
    const raw = colon === -1 ? '' : line.slice(colon + 1);
    const value = raw.startsWith(' ') ? raw.slice(1) : raw;
    if (name === 'data') this.data.push(value);
    else if (name === 'event') this.event = value;
    else if (name === 'id' && !value.includes('\0')) this.lastId = value;
  }

  private dispatch(out: StreamMessage[]): void {
    if (this.data.length > 0) out.push({ event: this.event === '' ? 'message' : this.event, data: this.data.join('\n'), id: this.lastId });
    this.data = [];
    this.event = '';
  }
}

export interface StreamOptions {
  signal: AbortSignal;
  idleMs: number;
  onOpen?: () => void;
}

export type StreamOpener = (signal: AbortSignal) => Promise<Response>;

function readerOf(res: Response): ReadableStreamDefaultReader<Uint8Array> {
  const type = res.headers.get('content-type') ?? '';
  const body = res.body;
  if (!type.includes('text/event-stream') || body === null || typeof body.getReader !== 'function') throw new StreamUnavailableError();
  return body.getReader();
}

export async function readEventStream(open: StreamOpener, onMessage: (message: StreamMessage) => boolean, opts: StreamOptions): Promise<void> {
  if (opts.signal.aborted) return;
  const control = new AbortController();
  const abort = (): void => {
    control.abort();
  };
  let idle = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      idle = true;
      control.abort();
    }, opts.idleMs);
  };
  opts.signal.addEventListener('abort', abort, { once: true });
  try {
    arm();
    const reader = readerOf(await open(control.signal));
    opts.onOpen?.();
    const decoder = new TextDecoder();
    const parser = new EventStreamParser();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      arm();
      for (const message of parser.push(decoder.decode(value, { stream: true }))) if (!onMessage(message)) return;
    }
  } catch (err) {
    if (idle) throw new StreamIdleError();
    throw err;
  } finally {
    clearTimeout(timer);
    opts.signal.removeEventListener('abort', abort);
    control.abort();
  }
}
