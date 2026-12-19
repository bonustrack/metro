import { join } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import type { TranscriptChunk } from '@metro-labs/core/runner-link';
import { appendHomeAt } from '../agent-user/home-append.js';

export type AppendAt = (path: string, offset: number, bytes: Buffer) => Promise<number | null>;

export class TranscriptSink {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly root: () => string, private readonly append: AppendAt = appendHomeAt) {}

  write(chunk: TranscriptChunk): Promise<number | null> {
    const next = this.chain.then(() => this.append(join(this.root(), chunk.path), chunk.offset, Buffer.from(chunk.data, 'base64')));
    this.chain = next.catch(() => undefined);
    return next.catch((err: unknown) => {
      log.warn({ err: errMsg(err) }, 'chat: a transcript line from the runner could not be kept, so Metro asks for it again');
      return chunk.offset;
    });
  }
}
