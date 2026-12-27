import type { IncomingMessage } from 'node:http';
import { CALL_ID_HEADER, CALLS_MAX, CALLS_PATH, PARENT_ID_HEADER, WORKER_ID_HEADER } from '@metro-labs/core/call-ids';
import { WORKER_ID_RE } from '@metro-labs/core/chat';
import { parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { headerText } from '@metro-labs/http/api-http';
import type { LiveModelUse } from '../chat/live.js';

const FIRST_MS = 1_000;
const AGAIN_MS = 2_000;
const TRIES_MAX = 5;
const WAITING_MAX = 1_000;
const TIMEOUT_MS = 10_000;

export type PrivateSpent = (chat: string, use: LiveModelUse) => void;

interface PrivateUsageDeps {
  url: string | null;
  token: () => string | null;
  spent: PrivateSpent;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  firstMs?: number;
  againMs?: number;
}

interface WaitingCall extends Pick<LiveModelUse, 'worker' | 'parent'> {
  chat: string;
  tries: number;
}

const countOf = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0);

function workerOf(req: IncomingMessage, header: string): string | null {
  const id = headerText(req, header);
  return WORKER_ID_RE.test(id) ? id : null;
}

export class PrivateUsage {
  private readonly waiting = new Map<string, WaitingCall>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: PrivateUsageDeps) {}

  note(chat: string, req: IncomingMessage, upstream: Response): void {
    const id = parseId(upstream.headers.get(CALL_ID_HEADER));
    if (id === null || this.waiting.size >= WAITING_MAX) return;
    this.waiting.set(id, { chat, worker: workerOf(req, WORKER_ID_HEADER), parent: workerOf(req, PARENT_ID_HEADER), tries: 0 });
    this.later(this.deps.firstMs ?? FIRST_MS);
  }

  private later(ms: number): void {
    if (this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.look().catch((err: unknown) => { log.warn({ err: errMsg(err) }, 'gateway: the usage of a private chat could not be counted'); });
    }, ms);
    this.timer.unref();
  }

  private async look(): Promise<void> {
    const asked = [...this.waiting].slice(0, CALLS_MAX);
    try {
      for (const call of await this.read(asked.map(([id]) => id))) this.count(call);
    } catch (err) {
      log.debug({ err: errMsg(err) }, 'gateway: the usage of a private chat could not be read');
    }
    for (const [id, call] of asked) {
      call.tries += 1;
      if (call.tries >= TRIES_MAX) this.waiting.delete(id);
    }
    if (this.waiting.size > 0) this.later(this.deps.againMs ?? AGAIN_MS);
  }

  private async read(ids: string[]): Promise<unknown[]> {
    const token = this.deps.token();
    if (this.deps.url === null || token === null) return [];
    const response = await (this.deps.fetch ?? fetch)(`${this.deps.url}${CALLS_PATH}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ids }),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`gateway.metro.box answered ${String(response.status)}`);
    const body: unknown = await response.json();
    return isRecord(body) && Array.isArray(body.calls) ? (body.calls as unknown[]) : [];
  }

  private count(row: unknown): void {
    if (!isRecord(row) || typeof row.id !== 'string') return;
    const call = this.waiting.get(row.id);
    if (call === undefined) return;
    this.waiting.delete(row.id);
    if (row.outcome !== 'ok' || typeof row.model !== 'string') return;
    const provider = typeof row.provider === 'string' ? row.provider : null;
    this.deps.spent(call.chat, { worker: call.worker, parent: call.parent, provider, model: row.model, calls: 1, tokens: countOf(row.tokens), micros: countOf(row.costMicros) });
  }
}
