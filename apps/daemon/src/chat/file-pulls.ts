import { Readable } from 'node:stream';
import { chatFilesOf, type ChatFile } from '@metro-labs/core/chat';
import { parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { CHAT_TICKET_HEADER } from '@metro-labs/http/chat-ticket';
import type { ChatFiles, StoredFile } from './files.js';

const PULL_MS = 3 * 60_000;
const HOST_RE = /^[a-z0-9.-]{1,253}(:\d{1,5})?$/i;
const LOCAL_RE = /^(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

export interface FilePullDeps {
  files: Pick<ChatFiles, 'find' | 'receive'>;
  ask: (chat: string, file: string) => Promise<Record<string, unknown>>;
  fetch?: typeof fetch;
}

interface Source {
  host: string;
  ticket: string;
}

interface Lent {
  message: string;
  file: ChatFile;
  sources: Source[];
}

const sourceOf = (raw: unknown): Source[] => (isRecord(raw) && typeof raw.host === 'string' && HOST_RE.test(raw.host) && typeof raw.ticket === 'string' ? [{ host: raw.host, ticket: raw.ticket }] : []);

function lentOf(raw: Record<string, unknown>, id: string): Lent | null {
  const message = parseId(raw.message);
  const file = chatFilesOf([raw.file])?.[0];
  if (message === null || file?.id !== id) return null;
  return { message, file, sources: Array.isArray(raw.sources) ? raw.sources.flatMap(sourceOf) : [] };
}

export class FilePulls {
  private readonly running = new Map<string, Promise<StoredFile | null>>();

  constructor(private readonly deps: FilePullDeps) {}

  get(chat: string, id: string): Promise<StoredFile | null> {
    const kept = this.deps.files.find(chat, id);
    if (kept !== null) return Promise.resolve(kept);
    const key = `${chat}/${id}`;
    const going = this.running.get(key);
    if (going !== undefined) return going;
    const next = this.pull(chat, id).finally(() => {
      this.running.delete(key);
    });
    this.running.set(key, next);
    return next;
  }

  private async lent(chat: string, id: string): Promise<Lent | null> {
    try {
      return lentOf(await this.deps.ask(chat, id), id);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  }

  private async pull(chat: string, id: string): Promise<StoredFile | null> {
    const lent = await this.lent(chat, id);
    for (const source of lent?.sources ?? []) {
      if (lent === null || !(await this.took(chat, lent, source))) continue;
      return this.deps.files.find(chat, id);
    }
    return null;
  }

  private async took(chat: string, { message, file }: Lent, { host, ticket }: Source): Promise<boolean> {
    try {
      const url = `${LOCAL_RE.test(host) ? 'http' : 'https'}://${host}/api/chat/files/${chat}/${file.id}`;
      const response = await (this.deps.fetch ?? fetch)(url, { headers: { [CHAT_TICKET_HEADER]: ticket }, redirect: 'error', signal: AbortSignal.timeout(PULL_MS) });
      if (!response.ok || response.body === null) throw new Error(`it answered ${String(response.status)}`);
      await this.deps.files.receive(chat, message, file, Readable.from(response.body));
      return true;
    } catch (err) {
      log.warn({ chat, host, err: errMsg(err) }, 'chat: a file could not be fetched from the server of another agent');
      return false;
    }
  }
}
