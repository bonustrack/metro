import type { IncomingMessage, ServerResponse } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Server as McpServer } from '@modelcontextprotocol/sdk/server/index.js';
import { readBodyBytes } from '@metro-labs/http/api-http';
import { agentKeyId, agentSignatureValid, readAgentProof } from '@metro-labs/http/agent-signature';
import type { McpApproval, McpConnectorEvent } from '@metro-labs/http/mcp-server-protocol';
import { McpEventLink, type EventTiming, type TakeEvent } from '../src/mcp-server/event-link.ts';
import { McpServerLink, type HoldApproval, type McpTiming } from '../src/mcp-server/link.ts';
import { readAgentKey } from '../src/connectors/agent-key.ts';
import { registerToolHandlers } from '../src/mcp/tool-dispatch.ts';
import { serve, type Served } from './serve.ts';

export const OWNER = 'org_01MCPOWNER0000000';
export const AGENT = 'agent000001';

export interface Seen {
  path: string;
  body: Record<string, unknown>;
  keyId: string;
  at: number;
}

export interface Reply {
  status: number;
  body: unknown;
}

export interface FakeMcpServer {
  base: string;
  seen: Seen[];
  signers: Set<string>;
  pending: McpApproval[];
  events: McpConnectorEvent[];
  settled: { id: string; outcome: string }[];
  answers: { id: string; decision: string }[];
  reply: ((path: string, count: number) => Reply | null) | null;
  holdMs: number;
  close: () => Promise<void>;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function answerOf(fake: FakeMcpServer, path: string, body: Record<string, unknown>): Promise<Reply> {
  if (path === '/v1/token' || path === '/v1/approvals/say') return { status: 200, body: { ok: true } };
  if (path === '/v1/approvals') {
    if (fake.pending.length === 0) await sleep(fake.holdMs);
    return { status: 200, body: { approvals: fake.pending } };
  }
  if (path === '/v1/inbox') {
    const settled = Array.isArray(body.settled) ? (body.settled as { id: string; outcome: string }[]) : [];
    fake.settled.push(...settled);
    fake.events = fake.events.filter((event) => !settled.some((entry) => entry.id === event.id));
    if (fake.events.length === 0) await sleep(fake.holdMs);
    return { status: 200, body: { events: fake.events } };
  }
  if (path === '/v1/approvals/answer') {
    const at = fake.pending.findIndex((row) => row.id === body.id);
    if (at < 0) return { status: 404, body: { error: 'no such approval' } };
    fake.pending.splice(at, 1);
    fake.answers.push({ id: String(body.id), decision: String(body.decision) });
    return { status: 200, body: { ok: true } };
  }
  return { status: 404, body: { error: 'not found' } };
}

async function handle(fake: FakeMcpServer, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const bytes = await readBodyBytes(req, 65536);
  const path = req.url ?? '';
  const body = bytes.length === 0 ? {} : (JSON.parse(bytes.toString('utf8')) as Record<string, unknown>);
  const proof = readAgentProof(req.headers.authorization);
  const request = { method: req.method ?? '', host: req.headers.host ?? '', path, body: bytes };
  const signer = [...fake.signers].find((key) => proof !== null && agentSignatureValid(request, proof, key));
  if (signer === undefined) {
    send(res, 401, { error: 'unknown agent', code: 'agent_key_missing' });
    return;
  }
  fake.seen.push({ path, body, keyId: agentKeyId(signer), at: Date.now() });
  const custom = fake.reply?.(path, fake.seen.filter((s) => s.path === path).length) ?? null;
  const reply = custom ?? (await answerOf(fake, path, body));
  send(res, reply.status, reply.body);
}

export async function fakeMcpServer(): Promise<FakeMcpServer> {
  const servers: Served[] = [];
  const fake: FakeMcpServer = {
    base: '',
    seen: [],
    signers: new Set(),
    pending: [],
    events: [],
    settled: [],
    answers: [],
    reply: null,
    holdMs: 50,
    close: async () => {
      for (const server of servers) {
        server.server.closeAllConnections();
        await server.close();
      }
    },
  };
  const server = await serve((req, res) => {
    handle(fake, req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500).end();
    });
  });
  servers.push(server);
  fake.base = server.base;
  return fake;
}

export const FAST: Partial<McpTiming> = { retryMs: 20, retryMaxMs: 160, idleMs: 30, minPollMs: 20, pollTimeoutMs: 3000 };

export function linkTo(fake: FakeMcpServer, dir: string, hold: HoldApproval, timing: Partial<McpTiming> = FAST, owner = OWNER): McpServerLink {
  return new McpServerLink({ url: fake.base, owner: () => owner, key: () => readAgentKey(dir), dir: () => dir, hold, timing });
}

export const FAST_EVENTS: Partial<EventTiming> = { retryMs: 20, retryMaxMs: 160, idleMs: 30, minPollMs: 20, pollTimeoutMs: 3000, olderServerMs: 60_000 };

export function eventLinkTo(fake: FakeMcpServer, dir: string, take: TakeEvent, timing: Partial<EventTiming> = FAST_EVENTS, owner = OWNER): McpEventLink {
  return new McpEventLink({ url: fake.base, owner: () => owner, key: () => readAgentKey(dir), take, timing });
}

export async function toolSession(chat = false, ephemeral = false): Promise<{ client: Client; close: () => Promise<void> }> {
  const server = new McpServer({ name: 'metro-test', version: '0' }, { capabilities: { tools: {} } });
  registerToolHandlers(server, undefined, { chat, ephemeral });
  const client = new Client({ name: chat ? 'chat' : 'runner', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, close: () => client.close() };
}

export const approval = (id: string, over: Partial<McpApproval> = {}): McpApproval => ({
  id,
  connector: 'notion',
  tool: 'update_page',
  preview: JSON.stringify({ page_id: 'p1', title: 'Weekly notes' }),
  requestedAt: Date.now(),
  ...over,
});
