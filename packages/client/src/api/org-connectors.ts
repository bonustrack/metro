import { filled, isRecord, recordOf, records, str, unexpected } from '../read.js';
import { builtInDaemon } from '../auth/daemon.js';
import { location, signInReturnUrl } from '../platform.js';
import { call, JSON_HEADERS, type CallInit } from './client.js';
import { accountIdentity, accountScopeIdentity, checkAccountIdentity } from '../auth/account.js';
import { connectorToolsOf, type ConnectorTool } from './connectors.js';
import { senderCardsOf, type SenderCard } from './senders.js';
import { agentEventsOf, offeredEventsOf, type AgentEvents, type AgentEventsChange, type OfferedEvent } from './connector-events.js';
import { policyOf, type ToolPolicy } from './policy.js';

type OrgConnectorAuth = 'none' | 'header' | 'oauth';

interface OrgConnectorAgent extends AgentEvents {
  id: string;
  readOnly: boolean;
  policy: ToolPolicy;
  assignedAt: string;
}

export interface OrgConnector {
  id: string;
  name: string;
  url: string;
  auth: OrgConnectorAuth;
  header: string | null;
  signIn: 'connected' | 'disconnected' | null;
  server: string | null;
  verifiedAt: string | null;
  clientId: string | null;
  readOnly: boolean;
  policy: ToolPolicy;
  createdAt: string;
  updatedAt: string;
  events: OfferedEvent[] | null;
  agents: OrgConnectorAgent[];
}

export interface OrgConnectors {
  connectors: OrgConnector[];
  admin: boolean;
}

export const orgConnectorSignedOut = (connector: Partial<Pick<OrgConnector, 'auth' | 'signIn'>>): boolean => connector.auth === 'oauth' && connector.signIn === 'disconnected';

export interface NewOrgConnector {
  name: string;
  url: string;
  header: string;
  value: string;
  clientId: string;
  clientSecret: string;
  oauthResource?: string;
  autoName?: boolean;
}

interface CopyOrgConnectorInput {
  organization: string;
  name: string;
  shareCredentials: true;
}

export interface CopiedOrgConnector {
  organization: string;
  connector: OrgConnector;
}

type OrgAddResult = { kind: 'added'; connector: OrgConnector } | { kind: 'oauth'; connector: OrgConnector; authorizeUrl: string };
export type OrgConnectorReturn = { kind: 'handoff'; handoff: string } | { kind: 'error'; error: string };

const RETURN_PARAM = 'org_connector';
const ERROR_PARAM = 'org_connector_error';
const base = (): string => `${builtInDaemon()}/api/connectors`;

export function orgInit(init: CallInit): CallInit {
  const identity = accountIdentity();
  const scope = accountScopeIdentity();
  return { ...init, checkAccount: () => {
    checkAccountIdentity(identity);
    if (scope !== accountScopeIdentity()) throw new Error('The Metro account changed. Start again.');
    init.checkAccount?.();
  } };
}

export const orgCall = (init: CallInit): Promise<unknown> => call(orgInit(init));

export const orgConnectorCallbackUrl = (): string => `${base()}/callback`;
const authOf = (value: unknown): OrgConnectorAuth => (value === 'header' || value === 'oauth' ? value : 'none');
const signInOf = (value: unknown): OrgConnector['signIn'] => (value === 'connected' || value === 'disconnected' ? value : null);
const orgPolicyOf = (value: Record<string, unknown>): ToolPolicy => Object.hasOwn(value, 'policy') ? policyOf(value.policy) : value.readOnly === true ? { write: 'deny' } : {};

export function toOrgConnector(value: unknown): OrgConnector {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') throw unexpected();
  return {
    id: value.id,
    name: value.name,
    url: str(value.url),
    auth: authOf(value.auth),
    header: filled(value.header),
    signIn: signInOf(value.signIn),
    server: filled(value.server),
    verifiedAt: filled(value.verifiedAt),
    clientId: filled(value.clientId),
    readOnly: value.readOnly === true,
    policy: orgPolicyOf(value),
    createdAt: str(value.createdAt),
    updatedAt: str(value.updatedAt),
    events: offeredEventsOf(value.events),
    agents: records(value.agents).map((a) => ({ id: str(a.id), readOnly: a.readOnly === true, policy: orgPolicyOf(a), assignedAt: str(a.assignedAt), ...agentEventsOf(a) })),
  };
}

const isWebAddress = (url: string): boolean => {
  try {
    const protocol = new URL(url).protocol;
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
};

function authorizeOf(body: Record<string, unknown>): string {
  const url = str(body.authorizeUrl);
  if (!isWebAddress(url)) throw new Error('That server sent a sign-in address Metro will not open.');
  return url;
}

export async function fetchOrgConnectors(): Promise<OrgConnectors> {
  const body = await orgCall({ method: 'GET', base: base() });
  if (!isRecord(body) || !Array.isArray(body.connectors)) throw unexpected();
  return { connectors: body.connectors.map(toOrgConnector), admin: body.admin === true };
}

export async function fetchOrgConnectorTools(id: string, signal?: AbortSignal): Promise<ConnectorTool[]> {
  return connectorToolsOf(await orgCall({ method: 'GET', base: base(), path: `/${id}/tools`, signal }));
}

function addPayload(input: NewOrgConnector): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = { name: input.name.trim(), url: input.url.trim(), returnTo: signInReturnUrl() };
  for (const key of ['header', 'value', 'clientId', 'clientSecret'] as const) if (input[key].trim() !== '') out[key] = input[key].trim();
  if (input.oauthResource?.trim()) out.oauthResource = input.oauthResource.trim();
  if (input.autoName === true) out.autoName = true;
  return out;
}

export async function addOrgConnector(input: NewOrgConnector): Promise<OrgAddResult> {
  const body = recordOf(await orgCall({ method: 'POST', base: base(), headers: JSON_HEADERS, body: JSON.stringify(addPayload(input)) }));
  const connector = toOrgConnector(body.connector);
  return body.authorizeUrl === undefined ? { kind: 'added', connector } : { kind: 'oauth', connector, authorizeUrl: authorizeOf(body) };
}

const change = async (id: string, body: Record<string, unknown>): Promise<OrgConnector> =>
  toOrgConnector(await orgCall({ method: 'PUT', base: base(), path: `/${id}`, headers: JSON_HEADERS, body: JSON.stringify(body) }));

export const renameOrgConnector = (id: string, name: string): Promise<OrgConnector> => change(id, { name });
export const setOrgConnectorPolicy = (id: string, policy: ToolPolicy): Promise<OrgConnector> => change(id, { policy });
export const replaceOrgConnectorKey = (id: string, header: string, value: string): Promise<OrgConnector> => change(id, { header: header.trim(), value: value.trim() });

export async function deleteOrgConnector(id: string): Promise<void> {
  await orgCall({ method: 'DELETE', base: base(), path: `/${id}` });
}

export function connectorCopyNameError(raw: string): string | null {
  const name = raw.trim();
  if (name === '') return 'Enter a connector name.';
  if (name.length > 64) return 'Use 64 characters or fewer for the connector name.';
  for (const ch of name) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return 'The connector name must not contain control characters.';
  }
  return null;
}

export async function copyOrgConnector(id: string, input: CopyOrgConnectorInput): Promise<CopiedOrgConnector> {
  const error = connectorCopyNameError(input.name);
  if (error !== null) throw new Error(error);
  if (!input.shareCredentials) throw new Error('Confirm that the destination can use the saved credentials.');
  const body = recordOf(await orgCall({
    method: 'POST', base: base(), path: `/${id}/copy`, headers: JSON_HEADERS,
    body: JSON.stringify({ organization: input.organization, name: input.name.trim(), shareCredentials: true }),
    retryOnUnauthorized: false, redirect: 'error',
  }));
  if (body.organization !== input.organization) throw unexpected();
  return { organization: body.organization, connector: toOrgConnector(body.connector) };
}

export const signInOrgConnector = async (id: string, checkAccount?: () => void, signal?: AbortSignal, oauthResource?: string): Promise<string> =>
  authorizeOf(recordOf(await orgCall({ method: 'POST', base: base(), path: `/${id}/sign-in`, headers: JSON_HEADERS, body: JSON.stringify({ returnTo: signInReturnUrl(), ...(oauthResource?.trim() ? { oauthResource: oauthResource.trim() } : {}) }), checkAccount, signal })));

export const signOutOrgConnector = async (id: string): Promise<OrgConnector> =>
  toOrgConnector(await orgCall({ method: 'DELETE', base: base(), path: `/${id}/sign-in` }));

export const completeOrgConnectorSignIn = async (handoff: string): Promise<OrgConnector> =>
  toOrgConnector(await orgCall({ method: 'POST', base: base(), path: '/complete', headers: JSON_HEADERS, body: JSON.stringify({ handoff }) }));

export const assignOrgConnector = async (id: string, agent: string): Promise<OrgConnector> =>
  toOrgConnector(await orgCall({ method: 'PUT', base: base(), path: `/${id}/agents/${agent}`, headers: JSON_HEADERS, body: JSON.stringify({}) }));

export const setOrgConnectorAgentPolicy = async (id: string, agent: string, policy: ToolPolicy): Promise<OrgConnector> =>
  toOrgConnector(await orgCall({ method: 'PUT', base: base(), path: `/${id}/agents/${agent}/policy`, headers: JSON_HEADERS, body: JSON.stringify({ policy }) }));

export const setConnectorAgentEvents = async (id: string, agent: string, change: AgentEventsChange): Promise<OrgConnector> =>
  toOrgConnector(await orgCall({ method: 'PUT', base: base(), path: `/${id}/agents/${agent}/events`, headers: JSON_HEADERS, body: JSON.stringify(change) }));

export const fetchConnectorPeople = async (id: string, agent: string): Promise<SenderCard[]> => senderCardsOf(await orgCall({ method: 'GET', base: base(), path: `/${id}/agents/${agent}/people` }));

export const unassignOrgConnector = async (id: string, agent: string): Promise<OrgConnector> =>
  toOrgConnector(await orgCall({ method: 'DELETE', base: base(), path: `/${id}/agents/${agent}` }));

export function readOrgConnectorReturn(search: string, hash = ''): { result: OrgConnectorReturn | null; search: string; hash: string } {
  const cut = hash.indexOf('?');
  const fromHash = cut !== -1 && /^#\/.*organization\/connectors\/[A-Za-z0-9_-]{11}\?/.test(hash);
  const params = new URLSearchParams(fromHash ? hash.slice(cut + 1) : search);
  const handoff = params.get(RETURN_PARAM);
  const error = params.get(ERROR_PARAM);
  if (handoff === null && error === null) return { result: null, search, hash };
  params.delete(RETURN_PARAM);
  params.delete(ERROR_PARAM);
  const result: OrgConnectorReturn = error === null ? { kind: 'handoff', handoff: handoff ?? '' } : { kind: 'error', error };
  const rest = params.toString();
  const query = rest === '' ? '' : `?${rest}`;
  return fromHash ? { result, search, hash: `${hash.slice(0, cut)}${query}` } : { result, search: query, hash };
}

export const orgConnectorReturnWaiting = (): boolean => readOrgConnectorReturn(location().search(), location().hash()).result !== null;

export function takeOrgConnectorReturn(): OrgConnectorReturn | null {
  const back = readOrgConnectorReturn(location().search(), location().hash());
  if (back.result !== null) {
    location().clearSearch(back.search.replace(/^\?/, ''));
    location().replace(back.hash);
  }
  return back.result;
}
