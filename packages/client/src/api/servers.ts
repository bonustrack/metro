import { filled, isRecord, pngAvatar, unexpected } from '../read.js';
import { call } from './client.js';
import { checkConnection, untilOnline } from './connection.js';
import { fetchMode } from './mode.js';
import { baseFromSegment, builtInDaemon, daemonBase } from '../auth/daemon.js';
import { rememberAgents } from '../auth/agent-route.js';
import { readItem, writeItem } from '../platform.js';

interface AgentRow {
  id: string;
  name: string | null;
  addedAt: string;
  avatar: string | null;
  slug: string | null;
}

export interface BoxServer extends AgentRow {
  kind: 'box';
  host: string;
  machine: boolean;
}

export interface RemoteServer extends AgentRow {
  kind: 'remote';
  host: null;
}

export type Server = BoxServer | RemoteServer;

const isBox = (server: Server): server is BoxServer => server.kind === 'box';

export const isRemote = (server: Server): server is RemoteServer => server.kind === 'remote';

export const boxesOf = (servers: Server[]): BoxServer[] => servers.filter(isBox);

type ServerState = 'live' | 'stopped' | 'offline' | 'updating';

export interface ServerStatus {
  state: ServerState;
  version: string | null;
  owner: string | null;
  updatingTo?: string;
}

const PROBE_MS = 6_000;
const UPDATE_KEY = 'metro.update:';
const UPDATE_MS = 10 * 60_000;
const listUrl = (): string => `${builtInDaemon()}/api/servers`;


function agentRowOf(value: Record<string, unknown> & { id: string }): AgentRow {
  return {
    id: value.id,
    name: filled(value.name),
    addedAt: typeof value.addedAt === 'string' ? value.addedAt : '',
    avatar: pngAvatar(value.avatar),
    slug: filled(value.slug),
  };
}

export function toServer(value: unknown): Server {
  if (!isRecord(value) || typeof value.id !== 'string') throw unexpected();
  const row = agentRowOf({ ...value, id: value.id });
  if (value.kind === 'remote') return { ...row, kind: 'remote', host: null };
  if (typeof value.host !== 'string') throw unexpected();
  return { ...row, kind: 'box', host: value.host, machine: value.machine !== false };
}

export const serverLabel = (server: Server): string => server.name ?? server.host ?? 'Agent';

export const agentSeed = (server: Server): string => server.host ?? server.id;

export async function fetchServers(): Promise<Server[]> {
  const body = await call({ method: 'GET', base: listUrl() });
  if (!isRecord(body) || !Array.isArray(body.servers)) throw unexpected();
  const servers = body.servers.map(toServer);
  rememberAgents(servers);
  return servers;
}

export async function addRemoteAgent(name: string): Promise<Server> {
  const server = toServer(await call({ method: 'POST', base: listUrl(), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'remote', name }) }));
  rememberAgents([server]);
  return server;
}

export async function addServer(host: string): Promise<Server> {
  const server = toServer(await call({ method: 'POST', base: listUrl(), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ host }) }));
  rememberAgents([server]);
  return server;
}

export async function setServerSlug(id: string, slug: string): Promise<Server> {
  const server = toServer(
    await call({ method: 'PUT', base: listUrl(), path: `/${id}`, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ slug }) }),
  );
  rememberAgents([server]);
  return server;
}

export async function renameServer(id: string, name: string): Promise<Server> {
  return toServer(
    await call({ method: 'PUT', base: listUrl(), path: `/${id}`, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) }),
  );
}

export async function setServerAvatar(id: string, avatar: string | null): Promise<Server> {
  return toServer(
    await call({
      method: 'PUT',
      base: listUrl(),
      path: `/${id}/avatar`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ avatar }),
    }),
  );
}

export async function moveServer(id: string, organization: string): Promise<Server> {
  return toServer(await call({ method: 'POST', base: `${builtInDaemon()}/api/servers/${id}/move`, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ organization }) }));
}

export async function moveBoxOwner(organization: string): Promise<void> {
  await call({ method: 'POST', base: `${daemonBase()}/api/owner`, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ owner: organization }) });
}

export async function removeServer(id: string): Promise<void> {
  await call({ method: 'DELETE', base: listUrl(), path: `/${id}` });
}

const offline = (): ServerStatus => ({ state: 'offline', version: null, owner: null });

export function noteUpdate(base: string, version: string, now = Date.now()): void {
  writeItem(`${UPDATE_KEY}${base}`, JSON.stringify({ version, at: now }));
}

function notedUpdate(key: string): { version: string; at: number } | null {
  try {
    const value: unknown = JSON.parse(readItem(key) ?? 'null');
    return isRecord(value) && typeof value.version === 'string' && typeof value.at === 'number' ? { version: value.version, at: value.at } : null;
  } catch {
    return null;
  }
}

export function duringUpdate(base: string, status: ServerStatus, now = Date.now()): ServerStatus {
  const key = `${UPDATE_KEY}${base}`;
  const update = notedUpdate(key);
  if (update === null) return status;
  if (status.version === update.version || now - update.at >= UPDATE_MS) {
    writeItem(key, null);
    return status;
  }
  return status.state === 'offline' ? { ...status, state: 'updating', updatingTo: update.version } : status;
}

function probeOnce(base: string): Promise<ServerStatus | null> {
  const stop = new AbortController();
  const late = setTimeout(() => {
    stop.abort();
  }, PROBE_MS);
  return fetchMode(base, stop.signal)
    .then(
      (mode): ServerStatus => ({ state: mode.stopped ? 'stopped' : 'live', version: mode.version, owner: mode.owner }),
      () => null,
    )
    .finally(() => {
      clearTimeout(late);
    });
}

async function probeTwice(base: string): Promise<ServerStatus | null> {
  const first = await probeOnce(base);
  if (first !== null) return first;
  if (!(await checkConnection())) return null;
  return (await probeOnce(base)) ?? ((await checkConnection()) ? offline() : null);
}

export async function probeServer(host: string): Promise<ServerStatus> {
  const base = baseFromSegment(host);
  for (;;) {
    const status = await probeTwice(base);
    if (status !== null) return duringUpdate(base, status);
    await untilOnline();
  }
}
