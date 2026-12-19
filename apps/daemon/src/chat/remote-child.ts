import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import WebSocket from 'ws';
import { errMsg, log } from '@metro-labs/core/log';
import { exitOf, runnerLine, runnerMessage, stderrOf, transcriptOf, type TranscriptChunk } from '@metro-labs/core/runner-link';
import type { ChatChild } from './process.js';
import type { TranscriptSink } from './transcripts.js';

const PAYLOAD_MAX = 16 * 1024 * 1024;
const HANDSHAKE_MS = 10_000;
const KILL_CLOSE_MS = 2_000;

function textOf(data: WebSocket.RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.from(new Uint8Array(data)).toString('utf8');
}

export class RemoteChild extends EventEmitter implements ChatChild {
  readonly stdin: Writable;
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly pid = undefined;
  readonly opened: Promise<boolean>;
  private readonly ws: WebSocket;
  private readonly pending: string[] = [];
  private partial = '';
  private open = false;
  private finished = false;
  private code: number | null = null;
  private writes: Promise<unknown> = Promise.resolve();

  constructor(url: string, key: string, setup: string, private readonly sink: TranscriptSink) {
    super();
    this.ws = new WebSocket(url, { headers: { authorization: `Bearer ${key}` }, maxPayload: PAYLOAD_MAX, handshakeTimeout: HANDSHAKE_MS, perMessageDeflate: false });
    this.pending.push(setup);
    this.stdin = new Writable({
      write: (chunk: Buffer, _encoding, done) => {
        this.input(chunk.toString('utf8'));
        done();
      },
      final: (done) => {
        this.send(runnerLine('eof'));
        done();
      },
    });
    this.opened = new Promise((resolve) => {
      this.ws.once('open', () => { resolve(true); });
      this.ws.once('close', () => { resolve(false); });
    });
    this.wire();
  }

  get usable(): boolean {
    return !this.finished && this.ws.readyState !== WebSocket.CLOSING && this.ws.readyState !== WebSocket.CLOSED;
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    if (this.finished) return false;
    this.send(runnerLine('signal', { signal: signal === 'SIGKILL' ? 'SIGKILL' : 'SIGTERM' }));
    if (signal === 'SIGKILL') setTimeout(() => { this.ws.terminate(); }, KILL_CLOSE_MS).unref();
    return true;
  }

  close(): void {
    this.ws.close(1000, 'not needed');
  }

  private wire(): void {
    this.ws.on('open', () => {
      this.open = true;
      for (const line of this.pending.splice(0)) this.ws.send(line);
    });
    this.ws.on('message', (data: WebSocket.RawData) => { this.received(textOf(data)); });
    this.ws.on('error', (err) => {
      log.warn({ err: errMsg(err) }, 'chat: the link to the runner failed');
      if (!this.open) this.fail(err);
    });
    this.ws.on('close', () => { this.ended(); });
  }

  private input(text: string): void {
    const lines = (this.partial + text).split('\n');
    this.partial = lines.pop() ?? '';
    for (const line of lines) if (line !== '') this.send(line);
  }

  private send(line: string): void {
    if (this.finished) return;
    if (!this.open) this.pending.push(line);
    else if (this.ws.readyState === WebSocket.OPEN) this.ws.send(line);
  }

  private received(text: string): void {
    const runner = runnerMessage(text);
    if (runner === null) {
      this.stdout.write(`${text}\n`);
      return;
    }
    const said = stderrOf(runner);
    if (said !== null) this.stderr.write(said);
    const code = exitOf(runner);
    if (code !== undefined) this.code = code;
    const chunk = transcriptOf(runner);
    if (chunk !== null) this.keep(chunk);
  }

  private keep(chunk: TranscriptChunk): void {
    this.writes = this.writes.then(async () => {
      const from = await this.sink.write(chunk);
      if (from !== null) this.send(runnerLine('resend', { path: chunk.path, from }));
    });
  }

  private fail(err: Error): void {
    if (this.finished) return;
    this.finished = true;
    this.emit('error', err);
  }

  private ended(): void {
    if (this.finished) return;
    this.finished = true;
    this.writes
      .catch(() => undefined)
      .finally(() => {
        this.stdout.end();
        this.stderr.end();
        this.emit('exit', this.code);
      })
      .catch((err: unknown) => { log.warn({ err: errMsg(err) }, 'chat: the end of a runner process could not be told'); });
  }
}
