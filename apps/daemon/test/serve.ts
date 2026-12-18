import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomInt } from 'node:crypto';

export interface Served {
  base: string;
  server: Server;
  close: () => Promise<void>;
}

export interface RpcCall {
  id: number;
  method: string;
  params: Record<string, unknown>;
}

type Listener = (req: IncomingMessage, res: ServerResponse) => void;

export async function serve(listener: Listener): Promise<Served> {
  const server = createServer(listener);
  for (;;) {
    const port = randomInt(10000, 30000);
    const bound = await new Promise<boolean>((resolve) => {
      server.once('error', () => { resolve(false); });
      server.listen(port, '127.0.0.1', () => { resolve(true); });
    });
    if (bound) return { base: `http://127.0.0.1:${String(port)}`, server, close: () => new Promise((done) => { server.close(() => { done(); }); }) };
  }
}

export const serveApi = (handle: (req: IncomingMessage, res: ServerResponse) => boolean): Promise<Served> =>
  serve((req, res) => {
    if (!handle(req, res)) res.writeHead(404).end();
  });

export const serveRpc = (answer: (call: RpcCall, req: IncomingMessage, res: ServerResponse) => Record<string, unknown> | null): Promise<Served> =>
  serve((req, res) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => { raw += chunk.toString('utf8'); });
    req.on('end', () => {
      const call = JSON.parse(raw) as RpcCall;
      const reply = answer(call, req, res);
      if (reply !== null) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: call.id, ...reply }));
    });
  });
