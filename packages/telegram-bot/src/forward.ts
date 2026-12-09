import { isRecord } from '@metro-labs/core/is-record';

interface ForwardTarget {
  url: string;
  secret: string;
}

interface ForwardOptions {
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  note?: (line: string) => void;
  limit?: number;
  keepMs?: number;
  timeoutMs?: number;
}

interface Queued {
  body: string;
  at: number;
}

const SECRET_HEADER = 'X-Telegram-Bot-Api-Secret-Token';
const QUEUE_LIMIT = 5_000;
const KEEP_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 15_000;
const FIRST_PAUSE_MS = 1_000;
const LONGEST_PAUSE_MS = 5 * 60 * 1000;

const POLLED = ['message', 'channel_post', 'my_chat_member', 'message_reaction', 'message_reaction_count'];

export const allowedUpdates = (forwarding: boolean): string[] => (forwarding ? [...POLLED, 'edited_message'] : POLLED);

export function forwardTargetOf(raw: unknown): ForwardTarget | null {
  if (!isRecord(raw) || typeof raw.url !== 'string' || typeof raw.secret !== 'string') return null;
  return { url: raw.url, secret: raw.secret };
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const plural = (n: number): string => `${String(n)} update${n === 1 ? '' : 's'}`;

function reasonOf(err: unknown): string {
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) return 'timeout';
  return 'network error';
}

export class UpdateForwarder {
  private readonly queue: Queued[] = [];
  private readonly account: string;
  private readonly target: ForwardTarget;
  private readonly opts: ForwardOptions;
  private draining = false;
  private refused = 0;
  private failures = 0;

  constructor(account: string, target: ForwardTarget, opts: ForwardOptions = {}) {
    this.account = account;
    this.target = target;
    this.opts = opts;
  }

  push(update: unknown): void {
    if (this.queue.length >= (this.opts.limit ?? QUEUE_LIMIT)) {
      if (this.refused === 0) this.note(`queue full at ${plural(this.queue.length)}, refused new updates`);
      this.refused += 1;
      return;
    }
    this.reportRefused();
    this.queue.push({ body: JSON.stringify(update), at: this.now() });
    this.start();
  }

  private start(): void {
    if (this.draining) return;
    this.draining = true;
    this.drain().catch((err: unknown) => {
      this.draining = false;
      this.note(`delivery loop failed: ${err instanceof Error ? err.name : 'unknown'}`);
    });
  }

  private async drain(): Promise<void> {
    for (;;) {
      this.dropExpired();
      const head = this.queue[0];
      if (head === undefined) {
        this.draining = false;
        return;
      }
      const failure = await this.deliver(head.body);
      if (failure === null) {
        this.queue.shift();
        this.recovered();
        this.reportRefused();
        continue;
      }
      this.failed(failure);
      await (this.opts.sleep ?? pause)(Math.min(FIRST_PAUSE_MS * 2 ** (this.failures - 1), LONGEST_PAUSE_MS));
    }
  }

  private async deliver(body: string): Promise<string | null> {
    try {
      const res = await (this.opts.fetch ?? fetch)(this.target.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [SECRET_HEADER]: this.target.secret },
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? TIMEOUT_MS),
      });
      await res.body?.cancel().catch(() => undefined);
      return res.ok ? null : `HTTP ${String(res.status)}`;
    } catch (err) {
      return reasonOf(err);
    }
  }

  private dropExpired(): void {
    const oldest = this.now() - (this.opts.keepMs ?? KEEP_MS);
    const kept = this.queue.findIndex((queued) => queued.at > oldest);
    const expired = kept === -1 ? this.queue.length : kept;
    if (expired === 0) return;
    this.queue.splice(0, expired);
    this.note(`could not deliver ${plural(expired)} within a day, dropped them`);
  }

  private failed(reason: string): void {
    this.failures += 1;
    if (this.failures === 1) this.note(`delivery failed (${reason}), retrying with ${plural(this.queue.length)} waiting`);
  }

  private recovered(): void {
    if (this.failures === 0) return;
    this.note(`delivering again after ${String(this.failures)} tries`);
    this.failures = 0;
  }

  private reportRefused(): void {
    if (this.refused === 0) return;
    this.note(`refused ${plural(this.refused)} while the queue was full`);
    this.refused = 0;
  }

  private now(): number {
    return this.opts.now === undefined ? Date.now() : this.opts.now();
  }

  private note(text: string): void {
    const line = `telegram-bot[${this.account}] forward: ${text}`;
    if (this.opts.note === undefined) process.stderr.write(`${line}\n`);
    else this.opts.note(line);
  }
}
