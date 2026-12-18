import { randomInt } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { handleGatewayRequest, type GatewayDeps } from '@metro-labs/inference/gateway';

const servers: Server[] = [];

export async function listen(server: Server): Promise<string> {
  const port = randomInt(10_000, 30_000);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  servers.push(server);
  return `http://127.0.0.1:${String(port)}`;
}

export function closeServers(): void {
  for (const server of servers.splice(0)) server.close();
}

export const startGateway = (deps: GatewayDeps): Promise<string> =>
  listen(
    createServer((req, res) => {
      if (!handleGatewayRequest(req, res, deps)) res.writeHead(404).end();
    }),
  );

export const readingServer = (answer: (req: IncomingMessage, body: string, res: ServerResponse) => void): Server =>
  createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      answer(req, Buffer.concat(chunks).toString('utf8'), res);
    });
  });

export const askGateway = (base: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(`${base}/gateway/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-metro-key': 'mk_ok', ...headers }, body: JSON.stringify(body) });
