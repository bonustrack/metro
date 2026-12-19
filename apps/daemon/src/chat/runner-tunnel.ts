import type { Socket } from 'node:net';
import { log } from '@metro-labs/core/log';
import { ESTABLISHED } from './runner-proxy-head.js';

export class Tunnel {
  private bytesOut = 0;
  private bytesIn = 0;
  private closedSides = 0;
  private readonly started = Date.now();
  private readonly idle: NodeJS.Timeout;

  constructor(private readonly client: Socket, private readonly upstream: Socket, private readonly host: string, idleMs: number) {
    this.idle = setTimeout(() => {
      this.destroy();
    }, idleMs);
  }

  start(rest: Buffer): void {
    for (const side of [this.client, this.upstream]) {
      side.setNoDelay(true);
      side.on('error', () => {
        this.destroy();
      });
      side.once('close', () => {
        this.sideClosed();
      });
    }
    this.client.on('data', (chunk: Buffer) => {
      this.bytesOut += chunk.length;
      this.idle.refresh();
    });
    this.upstream.on('data', (chunk: Buffer) => {
      this.bytesIn += chunk.length;
      this.idle.refresh();
    });
    this.client.write(ESTABLISHED);
    if (rest.length > 0) {
      this.bytesOut += rest.length;
      this.upstream.write(rest);
    }
    this.client.pipe(this.upstream);
    this.upstream.pipe(this.client);
    if (this.client.destroyed || this.upstream.destroyed) this.destroy();
  }

  private destroy(): void {
    this.client.destroy();
    this.upstream.destroy();
  }

  private sideClosed(): void {
    this.closedSides += 1;
    if (this.closedSides === 1) {
      this.endBoth();
      return;
    }
    clearTimeout(this.idle);
    log.info({ host: this.host, bytesOut: this.bytesOut, bytesIn: this.bytesIn, ms: Date.now() - this.started }, 'runner proxy: tunnel closed');
  }

  private endBoth(): void {
    for (const side of [this.client, this.upstream]) if (!side.destroyed) side.end();
  }
}
