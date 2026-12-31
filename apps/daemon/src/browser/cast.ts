import type { WebSocket } from 'ws';
import type { Page } from './page.js';

const JPEG = { format: 'jpeg', quality: 68, maxWidth: 1280, maxHeight: 800 };

export class Cast {
  private readonly viewers = new Map<WebSocket, Buffer | null>();
  private latest: Buffer | null = null;
  private meta = '';
  private stopped = false;

  constructor(private readonly send: Page['send'], private readonly failed: () => void) {}

  private deliver(socket: WebSocket): void {
    if (this.latest === null || socket.readyState !== socket.OPEN || socket.bufferedAmount > 8192) return;
    this.viewers.set(socket, this.latest);
    socket.send(this.latest);
  }

  private ready(socket: WebSocket): void {
    const sent = this.viewers.get(socket);
    if (!sent) return;
    this.viewers.set(socket, null);
    if (sent !== this.latest) this.deliver(socket);
  }

  watch(socket: WebSocket): void {
    if (this.stopped || this.viewers.size >= 16) {
      socket.close(this.stopped ? 1000 : 1013);
      return;
    }
    this.viewers.set(socket, null);
    socket.on('close', () => {
      if (!this.viewers.delete(socket) || this.viewers.size > 0) return;
      this.latest = null;
      this.send('Page.stopScreencast').catch(this.failed);
    });
    socket.on('message', (data, binary) => {
      if (!binary && Buffer.isBuffer(data) && data.equals(Buffer.from('ok'))) this.ready(socket);
      else socket.close(1008, 'watch only');
    });
    if (this.meta) socket.send(this.meta);
    if (this.viewers.size === 1) this.send('Page.startScreencast', JPEG).catch(this.failed);
    else this.deliver(socket);
  }

  location(url: URL, title: string): void {
    const label = (url.search && title.includes(url.search)) || (url.hash && title.includes(url.hash)) ? url.hostname : title;
    const meta = JSON.stringify({ title: label.slice(0, 200), url: (url.origin + url.pathname).slice(0, 1024) });
    if (this.meta === meta) return;
    this.meta = meta;
    for (const socket of this.viewers.keys()) if (socket.readyState === socket.OPEN && socket.bufferedAmount < 8192) socket.send(this.meta);
  }

  frame({ sessionId, data }: Record<string, unknown>): void {
    this.send('Page.screencastFrameAck', { sessionId }).catch(this.failed);
    if (!this.viewers.size || typeof data !== 'string' || data.length > 3_000_000) return;
    this.latest = Buffer.from(data, 'base64');
    for (const [socket, pending] of this.viewers) if (!pending) this.deliver(socket);
  }

  close(): void {
    this.stopped = true;
    this.latest = null;
    for (const socket of this.viewers.keys()) socket.close(1000, 'ended');
    this.viewers.clear();
  }
}
