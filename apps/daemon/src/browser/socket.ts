import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import type { Browsers } from './browsers.js';

const PATH = /^\/api\/chat\/browser\/([A-Za-z0-9_-]{43})$/;

export function browserSockets(browsers: Browsers): (req: IncomingMessage, socket: Duplex, head: Buffer) => boolean {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16, perMessageDeflate: false });
  return (req, socket, head) => {
    const ticket = PATH.exec(req.url ?? '')?.[1];
    if (ticket === undefined) return false;
    const watch = browsers.take(ticket);
    if (watch === null) socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    else wss.handleUpgrade(req, socket, head, watch);
    return true;
  };
}
