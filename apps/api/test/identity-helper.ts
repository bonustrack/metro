import { randomInt } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { JwksKeys } from '@metro-labs/http/user-token';
import { fakeIssuer, sessionClaims, type FakeIssuer } from '../../../packages/http/test/token-fixture.ts';

export const TEST_OWNER = 'org_01TESTOWNER000000';
export const TEST_STRANGER = 'org_01TESTSTRANGER00';

export type Who = string;

let issuer: Promise<FakeIssuer> | null = null;

const ensureIssuer = (): Promise<FakeIssuer> => (issuer ??= fakeIssuer());

export async function testKeys(): Promise<JwksKeys> {
  return new JwksKeys((await ensureIssuer()).url);
}

export async function bearer(claims: Record<string, unknown>): Promise<string> {
  return `Bearer ${(await ensureIssuer()).mint(sessionClaims(claims))}`;
}

export async function auth(who: Who, role: 'admin' | 'member' = 'admin'): Promise<string> {
  const started = await ensureIssuer();
  return `Bearer ${started.mint(sessionClaims({ org_id: who, role }))}`;
}

export async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(randomInt(10_000, 30_000), '127.0.0.1', resolve);
  });
  return `127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

export async function serve(handle: (req: IncomingMessage, res: ServerResponse) => boolean): Promise<{ server: Server; host: string; base: string }> {
  const server = createServer((req, res) => {
    if (!handle(req, res)) res.writeHead(404).end();
  });
  const host = await listen(server);
  return { server, host, base: `http://${host}` };
}

export function request(url: string, method: string, authorization: string, body?: unknown): Promise<Response> {
  return fetch(url, { method, headers: { authorization, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
