import { createHash } from 'node:crypto';
import { errMsg, log } from '@metro-labs/core/log';
import type { ListedModel } from './model-lists.js';

const LIST_TTL_MS = 60 * 60_000;
const KEPT_MAX = 2000;

export class ListCache {
  private readonly pending = new Map<string, Promise<ListedModel[]>>();
  private readonly kept = new Map<string, { at: number; list: ListedModel[] }>();

  constructor(private readonly now: () => number) {}

  async get(key: string, load: () => Promise<ListedModel[]>): Promise<ListedModel[]> {
    const hit = this.kept.get(key);
    if (hit !== undefined && this.now() - hit.at < LIST_TTL_MS) return hit.list;
    const prior = this.pending.get(key);
    if (prior !== undefined) return prior;
    const current = this.read(key, load, hit?.list);
    this.pending.set(key, current);
    try {
      return await current;
    } finally {
      this.pending.delete(key);
    }
  }

  private async read(key: string, load: () => Promise<ListedModel[]>, fallback: ListedModel[] | undefined): Promise<ListedModel[]> {
    try {
      const list = await load();
      this.keep(key, list);
      return list;
    } catch (err) {
      if (fallback === undefined) throw err;
      log.warn({ err: errMsg(err) }, 'models: the provider would not list its models, so the last list it gave stands');
      return fallback;
    }
  }

  private keep(key: string, list: ListedModel[]): void {
    const oldest = this.kept.keys().next();
    if (!this.kept.has(key) && this.kept.size >= KEPT_MAX && oldest.done !== true) this.kept.delete(oldest.value);
    this.kept.set(key, { at: this.now(), list });
  }
}

export const fingerprint = (...parts: string[]): string => createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);
