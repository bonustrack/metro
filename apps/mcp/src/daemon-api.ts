import type { IncomingMessage, ServerResponse } from 'node:http';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { readBodyBytes } from '@metro-labs/http/api-http';
import { MCP_PATHS, mcpAnswerOf, mcpSettledOf, mcpTokenHashOf, type McpApproval } from '@metro-labs/http/mcp-server-protocol';
import { AgentKeyMissing, refuseBrowser } from '@metro-labs/connectors/agent-auth';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import type { GrantItem } from '@metro-labs/connectors/db/asker-access';
import type { DeliveredApproval } from '@metro-labs/connectors/db/mcp-approvals';
import { STORE_CONNECTOR_KEY, storeNames, storeOfConnector, storePreview } from '@metro-labs/connectors/db/memory-stores';
import { agentConnectors, type AgentConnector } from './catalog.js';
import type { McpDeps } from './deps.js';
import { inboxFor } from './inbox.js';
import { sendBody } from './mcp-http.js';

const BODY_MAX = 16 * 1024;
const ROUTES = new Set<string>(Object.values(MCP_PATHS));

interface Signed {
  identity: AgentKeyRow;
  body: unknown;
}

class InputError extends ApiError {}

function bodyOf(bytes: Buffer): unknown {
  const text = bytes.toString('utf8').trim();
  if (text === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new InputError('The body must be JSON.', 400);
  }
}

function input<T>(read: () => T): T {
  try {
    return read();
  } catch (err) {
    throw new InputError(errMsg(err), 400);
  }
}

async function signed(req: IncomingMessage, deps: McpDeps): Promise<Signed> {
  refuseBrowser(req);
  const bytes = await readBodyBytes(req, BODY_MAX);
  const proof = deps.auth.proofOf(req);
  const identity = await deps.keys.find(proof.keyId);
  if (identity === null) throw new AgentKeyMissing();
  deps.auth.accept(req, bytes, proof, identity.signingKey, identity.owner);
  await deps.nonces.consume(proof, identity.owner);
  return { identity, body: bodyOf(bytes) };
}

function originOf(row: DeliveredApproval): Pick<McpApproval, 'origin' | 'keyLabel'> {
  if (row.origin === 'box') return { origin: 'box' };
  if (row.origin !== 'key') return {};
  return row.keyLabel === null ? { origin: 'key' } : { origin: 'key', keyLabel: row.keyLabel };
}

function openedPreview(deps: McpDeps, row: DeliveredApproval): string {
  try {
    return storePreview(deps.key, row);
  } catch (err) {
    log.warn({ agent: row.agent, id: row.id, err: errMsg(err) }, 'mcp: a memory collection approval preview could not be opened, so the box gets none');
    return '';
  }
}

function storeWire(deps: McpDeps, row: DeliveredApproval, name: string | undefined): McpApproval {
  return { id: row.id, connector: STORE_CONNECTOR_KEY, ...(name === undefined ? {} : { connectorName: name }), tool: row.tool, preview: openedPreview(deps, row), requestedAt: row.requestedAt, ...originOf(row) };
}

const grantOf = (connector: string): GrantItem => {
  const store = storeOfConnector(connector);
  return store === null ? { connector } : { store };
};

const narrowed = (allowed: string[] | null, asked: string[] | null | undefined): string[] | null =>
  asked === undefined || asked === null ? allowed : allowed === null ? asked : asked.filter((user) => allowed.includes(user));

type AudienceOf = (row: DeliveredApproval) => string[] | null;

async function audiencesOf(deps: McpDeps, identity: AgentKeyRow, rows: DeliveredApproval[]): Promise<AudienceOf> {
  const items = [...new Set(rows.map((row) => row.connector))];
  const [allowed, asked] = await Promise.all([
    Promise.all(items.map(async (item) => ({ item, audience: await deps.people.audience(identity.owner, grantOf(item)) }))),
    deps.people.asked(identity.owner, identity.agent, rows.map((row) => row.id)),
  ]);
  return (row) => {
    const entry = allowed.find((candidate) => candidate.item === row.connector);
    return entry === undefined ? [] : narrowed(entry.audience, asked.get(row.id));
  };
}

function wireRow(deps: McpDeps, row: DeliveredApproval, known: Map<string, AgentConnector>, stores: Map<string, string>): McpApproval {
  const store = storeOfConnector(row.connector);
  if (store !== null) return storeWire(deps, row, stores.get(store));
  const connector = known.get(row.connector);
  return { id: row.id, connector: connector?.key ?? row.connector, ...(connector === undefined ? {} : { connectorName: connector.name }), tool: row.tool, preview: row.preview, requestedAt: row.requestedAt, ...originOf(row) };
}

async function wireOf(deps: McpDeps, identity: AgentKeyRow, rows: DeliveredApproval[]): Promise<McpApproval[]> {
  if (rows.length === 0) return [];
  const known = new Map((await agentConnectors(deps, identity)).map((connector) => [connector.id, connector]));
  const stores = await storeNames(deps.memory.db(), identity.owner, rows.flatMap((row) => storeOfConnector(row.connector) ?? []));
  const audienceOf = await audiencesOf(deps, identity, rows);
  return rows.map((row) => ({ ...wireRow(deps, row, known, stores), audience: audienceOf(row) }));
}

async function pendingFor(deps: McpDeps, identity: AgentKeyRow, signal: AbortSignal): Promise<McpApproval[]> {
  const hold = AbortSignal.any([signal, AbortSignal.timeout(deps.approvalHoldMs)]);
  while (!signal.aborted) {
    const rows = await deps.approvals.deliver(identity, deps.now());
    if (rows.length > 0) return wireOf(deps, identity, rows);
    if (hold.aborted) break;
    await deps.waiters.wait(identity.agent, deps.approvalPollMs, hold);
  }
  return [];
}

async function route(path: string, req: IncomingMessage, deps: McpDeps, signal: AbortSignal): Promise<unknown> {
  const { identity, body } = await signed(req, deps);
  if (path === MCP_PATHS.token) {
    await deps.tokens.setHash(identity, input(() => mcpTokenHashOf(body)));
    log.info({ agent: identity.agent, owner: identity.owner }, 'mcp: an agent set its MCP token');
    return { ok: true };
  }
  if (path === MCP_PATHS.approvals) return { approvals: await pendingFor(deps, identity, signal) };
  if (path === MCP_PATHS.inbox) return { events: await inboxFor(deps, identity, input(() => mcpSettledOf(body)), signal) };
  const { id, decision } = input(() => mcpAnswerOf(body));
  if (!(await deps.approvals.answer(identity, id, decision, deps.now()))) throw new ApiError('No pending approval has that id.', 404);
  log.info({ agent: identity.agent, id, decision }, 'mcp: the owner answered an approval');
  return { ok: true };
}

function failed(res: ServerResponse, err: unknown): void {
  if (err instanceof AgentKeyMissing) sendBody(res, err.status, { error: err.message, code: 'agent_key_missing' });
  else if (err instanceof ApiError) sendBody(res, err.status, { error: err.message });
  else {
    log.warn({ err: errMsg(err) }, 'mcp: a daemon request failed');
    sendBody(res, 503, { error: 'mcp.metro.box could not answer. Try again.' });
  }
}

export function handleDaemonRequest(req: IncomingMessage, res: ServerResponse, deps: McpDeps): boolean {
  const path = (req.url ?? '').split('?')[0] ?? '';
  if (!ROUTES.has(path)) return false;
  if (req.method !== 'POST') {
    sendBody(res, 405, { error: 'method not allowed' }, { allow: 'POST' });
    return true;
  }
  const stop = new AbortController();
  res.on('close', () => {
    stop.abort();
  });
  route(path, req, deps, stop.signal)
    .then((body) => {
      sendBody(res, 200, body);
    })
    .catch((err: unknown) => {
      failed(res, err);
    });
  return true;
}
