import { readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { CHAT_FILE_MAX, type ChatReply } from '@metro-labs/core/chat';
import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { ensureSecureDir, readJson, writeSecure } from '@metro-labs/core/secure-fs';
import { ApiError } from '@metro-labs/http/api-error';
import type { SavedPost } from '../chat/delivery.js';
import type { ChatFiles } from '../chat/files.js';

export interface VideoTarget {
  owner: string;
  server: string;
  chat: string;
  after: string;
  users: string[];
}

type Action = 'submit' | 'status' | 'download';
interface Job extends VideoTarget {
  id: string;
  at: number;
  key: string;
  action: Action;
  ticket: string;
  sent?: boolean;
  jobId?: string;
  cost?: number | null;
  reply?: ChatReply;
}

interface JobsHost {
  dir: string;
  now: () => number;
  current: (target: VideoTarget) => boolean;
  request: (target: VideoTarget, body: Record<string, unknown>) => Promise<Response>;
  save: (name: string, response: Response) => Promise<{ path: string; size: number }>;
  share: ChatFiles['share'];
  post: (post: SavedPost) => Promise<void>;
  refused: (err: unknown) => boolean;
}

const POLL_MS = 15_000;
const HOUR = 60 * 60_000;
const STALE_MS = 11 * HOUR;
const RETRY_MAX_MS = 5 * 60_000;
const WINDOW_CLOSED = 410;
const message = (text: string): ChatReply => ({ state: 'done', error: null, parts: [{ type: 'text', text }] });
const charge = (cost: unknown): string => typeof cost === 'number' ? ` OpenRouter cost: $${String(cost)}.` : '';

function chargeNote(job: Job, status: number): string {
  if (job.action !== 'submit') return charge(job.cost);
  if (job.sent === false && status !== WINDOW_CLOSED) return ' No video job was created, so nothing was charged.';
  return ' The submission may have incurred a charge. Do not submit another job before checking the activity on OpenRouter.';
}

const failure = (job: Job, { message: reason, status }: ApiError): ChatReply => message(`Video ${job.id}: ${reason}${chargeNote(job, status)}`);

async function result(host: JobsHost, job: Job, response: Response): Promise<ChatReply> {
  const name = `video-${job.id}.mp4`;
  const { path, size } = await host.save(name, response);
  if (!host.current(job)) throw new Error('The agent changed during the download');
  const saved = `Video saved at ${path}.${charge(job.cost)}`;
  if (size > CHAT_FILE_MAX) return message(`${saved} It exceeds the 64 MB chat limit, so it is not attached.`);
  try {
    const file = await host.share({ chat: job.chat, message: job.id, name, path, type: 'video/mp4' });
    const reply = message(saved);
    reply.parts.push({ type: 'file', file });
    return reply;
  } catch {
    return message(`${saved} Metro could not attach it to this chat.`);
  }
}

async function advance(host: JobsHost, job: Job): Promise<Job> {
  const response = await host.request(job, { action: job.action, ticket: job.ticket });
  if (!host.current(job)) {
    await response.body?.cancel();
    return job;
  }
  if (job.action === 'download') return { ...job, reply: await result(host, job, response) };
  const data: unknown = await response.json();
  if (!isRecord(data)) throw new Error('Invalid video response');
  if (job.action === 'submit' && typeof data.jobId === 'string' && typeof data.ticket === 'string') return { ...job, action: 'status', ticket: data.ticket, jobId: data.jobId };
  if (job.action !== 'status') throw new Error('Missing video receipt');
  return polled(job, data);
}

function polled(job: Job, data: Record<string, unknown>): Job {
  if (data.state === 'pending' || data.state === 'in_progress') return job;
  const cost = typeof data.cost === 'number' ? data.cost : null;
  if (data.state === 'completed' && typeof data.ticket === 'string') return { ...job, action: 'download', ticket: data.ticket, cost };
  if (data.state === 'cancelled' || data.state === 'expired' || data.state === 'failed') return { ...job, reply: message(`Video ${job.id}: OpenRouter reported ${data.state}.${charge(cost)}`) };
  throw new Error('Missing video status');
}

export class VideoJobs {
  private readonly busy = new Set<string>();
  private readonly waits = new Map<string, { until: number; delay: number }>();

  constructor(private readonly host: JobsHost) {}

  private path(id: string): string {
    return join(this.host.dir, `${id}.json`);
  }

  private store(job: Job): void {
    writeSecure(this.path(job.id), JSON.stringify(job.reply === undefined ? job : { ...job, ticket: '' }));
  }

  enqueue(target: VideoTarget, key: string, ticket: string): string {
    const id = newId();
    this.store({ ...target, id, key, ticket, action: 'submit', sent: false, at: this.host.now() });
    return id;
  }

  start(): void {
    const run = (): void => {
      this.tick().catch(() => { log.warn('video: could not read the pending jobs'); });
    };
    run();
    setInterval(run, POLL_MS).unref();
  }

  private retry(id: string): void {
    const delay = Math.min(RETRY_MAX_MS, 2 * (this.waits.get(id)?.delay ?? POLL_MS));
    this.waits.set(id, { delay, until: this.host.now() + delay });
    log.warn({ id }, 'video: job interrupted, will resume from the last saved step');
  }

  async tick(): Promise<void> {
    ensureSecureDir(this.host.dir);
    for (const file of readdirSync(this.host.dir)) {
      const id = file.endsWith('.json') ? parseId(file.slice(0, -5)) : null;
      if (id === null || this.busy.has(id) || (this.waits.get(id)?.until ?? 0) > this.host.now()) continue;
      this.busy.add(id);
      try {
        await this.process(id);
        this.waits.delete(id);
      } catch {
        this.retry(id);
      } finally {
        this.busy.delete(id);
      }
    }
  }

  private async process(id: string): Promise<void> {
    const job = readJson<Job | null>(this.path(id), null);
    if (job === null || job.id !== id || !this.host.current(job)) return;
    if (job.reply !== undefined) {
      try {
        await this.host.post({ id, chat: job.chat, after: job.after, reply: job.reply });
      } catch (err) {
        if (!this.host.refused(err)) throw err;
        log.warn({ id }, 'video: metro.box refused the follow-up');
      }
      unlinkSync(this.path(id));
      return;
    }
    await this.step(job);
  }

  private async step(job: Job): Promise<void> {
    let next: Job;
    try {
      if (this.host.now() - job.at >= STALE_MS) throw new ApiError('The recovery window closed without a confirmed result.', WINDOW_CLOSED);
      if (job.sent === false) this.store({ ...job, sent: true });
      next = await advance(this.host, job);
    } catch (err) {
      if (!(err instanceof ApiError) || err.status >= 500) throw err;
      next = { ...job, reply: failure(job, err) };
    }
    if (next !== job && this.host.current(job)) this.store(next);
  }
}
