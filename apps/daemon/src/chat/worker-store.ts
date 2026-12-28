import { readFileSync } from 'node:fs';
import { chatModelOf, isChatEffort, type ChatEffort, type ChatModel } from '@metro-labs/core/chat';
import type { WorkerEnd } from '@metro-labs/core/chat-workers';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { writeSecure } from '@metro-labs/core/secure-fs';
import { workerStartOf, type WorkerStart } from '@metro-labs/core/worker-choice';

export interface PoolWorker {
  id: string;
  chat: string;
  author: string;
  title: string;
  task: string;
  start: WorkerStart;
  after: string;
  effort: ChatEffort | null;
  model: ChatModel | null;
  session: string | null;
  end: WorkerEnd | null;
  report: string;
  startedAt: number;
  cuts: number;
  told: number;
}

const TEXTS = ['id', 'chat', 'author', 'title', 'task', 'after', 'report'] as const;
const ENDS: readonly unknown[] = ['done', 'failed', 'stopped'];

const isEnd = (raw: unknown): raw is WorkerEnd => ENDS.includes(raw);
const countOf = (raw: unknown): number => (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? raw : 0);

function textsOf(raw: Record<string, unknown>): Record<(typeof TEXTS)[number], string> | null {
  const texts = { id: '', chat: '', author: '', title: '', task: '', after: '', report: '' };
  for (const key of TEXTS) {
    const value = raw[key];
    if (typeof value !== 'string') return null;
    texts[key] = value;
  }
  return texts;
}

function workerOf(raw: unknown): PoolWorker | null {
  if (!isRecord(raw)) return null;
  const texts = textsOf(raw);
  const start = workerStartOf(raw.start);
  if (texts === null || start === null) return null;
  return {
    ...texts, start,
    effort: isChatEffort(raw.effort) ? raw.effort : null,
    model: chatModelOf(raw.model),
    session: typeof raw.session === 'string' ? raw.session : null,
    end: isEnd(raw.end) ? raw.end : null,
    startedAt: countOf(raw.startedAt), cuts: countOf(raw.cuts), told: countOf(raw.told),
  };
}

export class WorkerStore {
  private readonly workers = new Map<string, PoolWorker>();

  constructor(private readonly file: string | null) {
    this.read();
  }

  all(): PoolWorker[] {
    return [...this.workers.values()];
  }

  get(id: string): PoolWorker | undefined {
    return this.workers.get(id);
  }

  put(worker: PoolWorker): void {
    this.workers.set(worker.id, worker);
    this.write();
  }

  drop(id: string): void {
    if (this.workers.delete(id)) this.write();
  }

  private read(): void {
    if (this.file === null) return;
    try {
      const raw: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      for (const one of isRecord(raw) && Array.isArray(raw.workers) ? raw.workers : []) {
        const worker = workerOf(one);
        if (worker !== null) this.workers.set(worker.id, worker);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn({ err: errMsg(err) }, 'chat: the list of workers could not be read, so none of them goes on by itself');
    }
  }

  private write(): void {
    if (this.file === null) return;
    try {
      writeSecure(this.file, JSON.stringify({ version: 1, workers: this.all() }));
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'chat: the list of workers could not be kept, so a restart now would lose them');
    }
  }
}
