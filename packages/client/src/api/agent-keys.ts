import { builtInDaemon } from '../auth/daemon.js';
import { filled, isRecord, recordOf } from '../read.js';
import { approvalOf, type Approval, type Decision } from './approvals.js';
import { orgCall } from './org-connectors.js';

export const MCP_URL = 'https://mcp.metro.box';
export const GATEWAY_URL = 'https://gateway.metro.box';

export const KEY_SCOPES = ['connectors', 'memory', 'gateway'] as const;

export type KeyScope = (typeof KEY_SCOPES)[number];

export interface AgentKey {
  id: string;
  label: string;
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
  scopes: KeyScope[];
}

export interface NewAgentKey {
  key: AgentKey;
  secret: string;
}

export interface RemoteApproval {
  approval: Approval;
  connector: string;
  connectorName: string | null;
  connectorUrl: string | null;
}

const JSON_HEADERS = { 'content-type': 'application/json' };
const SECRET_RE = /^mcp_[A-Za-z0-9_-]{43}$/;
const unexpected = (): Error => new Error('Metro returned an unexpected response.');
const base = (agent: string): string => `${builtInDaemon()}/api/agents/${encodeURIComponent(agent)}`;
const time = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

export function keyOf(value: unknown): AgentKey | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.label !== 'string') return null;
  const createdAt = time(value.createdAt);
  if (createdAt === null) return null;
  return { id: value.id, label: value.label, createdAt, lastUsedAt: time(value.lastUsedAt), revokedAt: time(value.revokedAt), scopes: scopesOf(value.scopes) };
}

function scopesOf(value: unknown): KeyScope[] {
  if (!Array.isArray(value)) return ['connectors'];
  return KEY_SCOPES.filter((scope) => value.includes(scope));
}

export async function fetchAgentKeys(agent: string): Promise<AgentKey[]> {
  const body = await orgCall({ method: 'GET', base: base(agent), path: '/tokens' });
  if (!isRecord(body) || !Array.isArray(body.tokens)) throw unexpected();
  return body.tokens.flatMap((raw) => {
    const key = keyOf(raw);
    return key === null ? [] : [key];
  });
}

export async function createAgentKey(agent: string, label: string, scopes: KeyScope[]): Promise<NewAgentKey> {
  const body = recordOf(await orgCall({ method: 'POST', base: base(agent), path: '/tokens', headers: JSON_HEADERS, body: JSON.stringify({ label: label.trim(), scopes }) }));
  const key = keyOf(body.token);
  if (key === null || !isKeySecret(body.key)) throw unexpected();
  return { key, secret: body.key };
}

export async function setAgentKeyScopes(agent: string, id: string, scopes: KeyScope[]): Promise<AgentKey> {
  const body = recordOf(await orgCall({ method: 'PATCH', base: base(agent), path: `/tokens/${encodeURIComponent(id)}`, headers: JSON_HEADERS, body: JSON.stringify({ scopes }) }));
  const key = keyOf(body.token);
  if (key === null) throw unexpected();
  return key;
}

export async function revokeAgentKey(agent: string, id: string): Promise<void> {
  await orgCall({ method: 'DELETE', base: base(agent), path: `/tokens/${encodeURIComponent(id)}` });
}

export const isKeySecret = (value: unknown): value is string => typeof value === 'string' && SECRET_RE.test(value);

export const reachesMcp = (scopes: readonly KeyScope[]): boolean => scopes.includes('connectors') || scopes.includes('memory');

export const claudeCommand = (secret: string): string => `claude mcp add --transport http metro ${MCP_URL} --header "Authorization: Bearer ${secret}"`;

export const gatewaySnippet = (secret: string): string =>
  ["import Anthropic from '@anthropic-ai/sdk';", '', `const ai = new Anthropic({ baseURL: '${GATEWAY_URL}', apiKey: '${secret}' });`, "await ai.messages.create({ model: 'metro', max_tokens: 1024, messages: [{ role: 'user', content: 'Hello' }] });"].join('\n');

function remoteApprovalOf(raw: unknown): RemoteApproval | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.tool !== 'string' || typeof raw.connector !== 'string') return null;
  const requestedAt = time(raw.requestedAt);
  const key = typeof raw.connectorKey === 'string' && raw.connectorKey !== '' ? raw.connectorKey : raw.connector;
  const approval = approvalOf({ id: raw.id, tool: `${key}.${raw.tool}`, preview: raw.preview, line: '', requestedAt: requestedAt === null ? '' : new Date(requestedAt).toISOString(), requestedBy: raw.requestedBy });
  return approval === null ? null : { approval, connector: raw.connector, connectorName: filled(raw.connectorName), connectorUrl: filled(raw.connectorUrl) };
}

export function toRemoteApprovals(body: unknown): RemoteApproval[] {
  if (!isRecord(body) || !Array.isArray(body.approvals)) throw unexpected();
  return body.approvals
    .flatMap((raw) => {
      const found = remoteApprovalOf(raw);
      return found === null ? [] : [found];
    })
    .sort((a, b) => b.approval.requestedAt.localeCompare(a.approval.requestedAt));
}

export const fetchRemoteApprovals = async (agent: string): Promise<RemoteApproval[]> => toRemoteApprovals(await orgCall({ method: 'GET', base: base(agent), path: '/approvals' }));

export async function decideRemoteApproval(agent: string, id: string, decision: Decision): Promise<void> {
  await orgCall({ method: 'POST', base: base(agent), path: `/approvals/${encodeURIComponent(id)}`, headers: JSON_HEADERS, body: JSON.stringify({ decision }) });
}
