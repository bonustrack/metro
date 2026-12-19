import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { errMsg, log } from '@metro-labs/core/log';
import { runnerLine, TRANSCRIPT_CHUNK } from '@metro-labs/core/runner-link';
import { sessionIdOf, sessionPath } from '@metro-labs/core/session-paths';

const EVERY_MS = 1_000;
const CHUNKS_PER_TICK = 8;

function sizeOf(path: string): number | null {
  try {
    const stat = statSync(path);
    return stat.isFile() ? stat.size : null;
  } catch {
    return null;
  }
}

function readAt(path: string, from: number, length: number): Buffer {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(length);
    return buffer.subarray(0, readSync(fd, buffer, 0, length, from));
  } finally {
    closeSync(fd);
  }
}

export class TranscriptMirror {
  private readonly sessions = new Set<string>();
  private readonly sent = new Map<string, number>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly root: string, private readonly send: (line: string) => void, private readonly everyMs = EVERY_MS) {}

  watch(session: string): void {
    if (sessionIdOf(session) === null) return;
    this.sessions.add(session);
    this.timer ??= setInterval(() => { this.flush(); }, this.everyMs);
    this.timer.unref();
  }

  resend(path: string, from: number): void {
    const at = sessionPath(path);
    if (at === null || !this.sessions.has(at.session)) return;
    this.sent.set(path, Math.min(from, sizeOf(join(this.root, path)) ?? 0));
  }

  flush(): void {
    try {
      for (const session of this.sessions) for (const path of this.filesOf(session)) this.sendNew(path);
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'runner: a transcript could not be read to send to Metro');
    }
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.flush();
  }

  private filesOf(session: string): string[] {
    const folder = join(this.root, session);
    const inside = existsSync(folder) ? readdirSync(folder, { recursive: true, encoding: 'utf8' }).map((name) => `${session}/${name.split(sep).join('/')}`) : [];
    return [`${session}.jsonl`, ...inside].filter((path) => sessionPath(path)?.session === session);
  }

  private sendNew(path: string): void {
    const size = sizeOf(join(this.root, path));
    if (size === null) return;
    let from = this.sent.get(path) ?? 0;
    if (size < from) from = size;
    for (let n = 0; n < CHUNKS_PER_TICK && from < size; n += 1) {
      const bytes = readAt(join(this.root, path), from, Math.min(TRANSCRIPT_CHUNK, size - from));
      if (bytes.length === 0) break;
      this.send(runnerLine('transcript', { path, offset: from, data: bytes.toString('base64') }));
      from += bytes.length;
    }
    this.sent.set(path, from);
  }
}
