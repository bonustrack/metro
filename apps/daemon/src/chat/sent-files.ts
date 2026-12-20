import { CHAT_FILE_MAX, fileNameOf, fileTypeOf } from '@metro-labs/core/chat';
import { log } from '@metro-labs/core/log';

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const SENT_MAX = 4;

export interface SentFile {
  name: string;
  type: string;
  bytes: Buffer;
}

interface Collecting {
  chunks: Buffer[];
  size: number;
  bad: boolean;
}

const chunkOf = (value: unknown): Buffer | null => (typeof value === 'string' && value.length % 4 === 0 && BASE64_RE.test(value) ? Buffer.from(value, 'base64') : null);

const keyOf = (value: Record<string, unknown>): string | null =>
  typeof value.r === 'string' && typeof value.n === 'number' && Number.isInteger(value.n) ? `${value.r}/${String(value.n)}` : null;

export class SentFiles {
  private readonly files = new Map<string, Collecting>();

  add(value: Record<string, unknown>): void {
    const key = keyOf(value);
    if (key === null) return;
    const file = this.files.get(key) ?? this.start(key);
    if (file === null || file.bad) return;
    const data = chunkOf(value.data);
    if (data === null || value.at !== file.size || file.size + data.length > CHAT_FILE_MAX) {
      file.bad = true;
      file.chunks = [];
      log.warn({ key }, 'chat: a file the runner sent arrived broken, so it is left out of the reply');
      return;
    }
    file.chunks.push(data);
    file.size += data.length;
  }

  take(value: Record<string, unknown>): SentFile | null {
    const key = keyOf(value);
    const file = key === null ? undefined : this.files.get(key);
    if (key === null || file === undefined) return null;
    this.files.delete(key);
    const name = fileNameOf(value.name);
    if (file.bad || name === null || value.size !== file.size || file.size === 0) return null;
    return { name, type: fileTypeOf(value.type), bytes: Buffer.concat(file.chunks) };
  }

  private start(key: string): Collecting | null {
    if (this.files.size >= SENT_MAX) {
      log.warn({ key }, 'chat: the runner sent more files at once than Metro keeps, so this one is left out');
      return null;
    }
    const file: Collecting = { chunks: [], size: 0, bad: false };
    this.files.set(key, file);
    return file;
  }
}
