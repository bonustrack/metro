import type { WebSocket } from 'ws';
import { BROWSER_CURSOR_MS, type BrowserCursor } from '@metro-labs/core/browser';
import type { Point } from './in-page.js';
import type { Page } from './page.js';
import { VIEWPORT } from './pipe.js';

const JPEG = { format: 'jpeg', quality: 68, maxWidth: 1280, maxHeight: 800 };

export class Cast {
  private readonly viewers = new Map<WebSocket, Buffer | null>();
  private latest: Buffer | null = null;
  private meta = '';
  cursor: BrowserCursor | null = null;
  private readonly behind = new WeakSet<WebSocket>();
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
    if (this.behind.delete(socket) && this.cursor) this.show(socket, this.cursor);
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
    if (this.cursor) this.show(socket, { ...this.cursor, kind: 'move' });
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

  private show(socket: WebSocket, cursor: BrowserCursor): boolean {
    if (socket.readyState !== socket.OPEN) return false;
    if (socket.bufferedAmount > 8192) this.behind.add(socket);
    else socket.send(JSON.stringify({ cursor }));
    return true;
  }

  async point(kind: BrowserCursor['kind'], { x, y }: Point): Promise<void> {
    const moved = this.cursor?.x !== x || this.cursor.y !== y;
    const cursor = { kind, x, y, ...VIEWPORT };
    this.cursor = cursor;
    const watched = [...this.viewers.keys()].filter((socket) => this.show(socket, cursor)).length > 0;
    if (watched && moved && kind !== 'click') await new Promise((resolve) => setTimeout(resolve, BROWSER_CURSOR_MS));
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
