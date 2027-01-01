import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { BROWSER_PATH } from '@metro-labs/core/browser';
import { PHONE_BROWSER_PATH, PHONE_IMAGE_MAX, PHONE_TEXT_MAX } from '@metro-labs/core/phone-browser';

type Upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => boolean;

interface Grants {
  take: (ticket: string) => ((socket: WebSocket) => void) | null;
}

function ticketSockets(base: string, grants: Grants, maxPayload: number): Upgrade {
  const wss = new WebSocketServer({ noServer: true, maxPayload, perMessageDeflate: false });
  const path = new RegExp(`^${base}/([A-Za-z0-9_-]{43})$`);
  return (req, socket, head) => {
    const ticket = path.exec(req.url ?? '')?.[1];
    if (ticket === undefined) return false;
    const open = grants.take(ticket);
    if (open === null) socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    else wss.handleUpgrade(req, socket, head, open);
    return true;
  };
}

export const browserSockets = (browsers: Grants): Upgrade => ticketSockets(BROWSER_PATH, browsers, 16);
export const phoneSockets = (phones: Grants): Upgrade => ticketSockets(PHONE_BROWSER_PATH, phones, 2 * PHONE_IMAGE_MAX + 6 * PHONE_TEXT_MAX);
