import type { ConnectorIcon } from '@metro-labs/core/brands';
import { errMsg, log } from '@metro-labs/core/log';
import { ApiError } from '@metro-labs/http/api-error';
import { listRemoteServer, type RemoteServer, type RemoteTool } from '@metro-labs/http/connector-tools';
import { publicEvents, publicIcons, publicTools } from '@metro-labs/connectors/catalogue';
import type { ToolListing } from '@metro-labs/connectors/db/connector-tools';
import type { AgentConnector } from './catalog.js';
import { withCredential } from './credential.js';
import type { McpDeps } from './deps.js';
import type { McpIdentity } from './identity.js';
import { CallError } from './errors.js';
import type { ToolGroup } from './policy.js';
import { deadlineFetch } from './vendor.js';

export const FIRST_LIST_WAIT_MS = 8_000;
const LIST_DEADLINE_MS = 30_000;

export interface ConnectorListing {
  status: 'ok' | 'listing' | 'signin' | 'unavailable';
  tools: RemoteTool[];
  icons: ConnectorIcon[];
  listedAt?: number;
  error?: string;
  relisted?: true;
}

export function failureOf(err: unknown, name: string): CallError {
  if (err instanceof CallError) return err;
  if (err instanceof ApiError) return new CallError('unavailable', err.status === 429 ? err.message : `${name} could not be reached: ${err.message}`);
  log.warn({ err: errMsg(err) }, 'mcp: a connector request failed');
  return new CallError('unavailable', `Metro could not use ${name} right now. Try again in a few minutes.`);
}

export const groupsOf = (tools: RemoteTool[]): Record<string, ToolGroup> => Object.fromEntries(tools.map((tool) => [tool.name, tool.readOnly ? 'read' : 'write']));

function refresh(deps: McpDeps, identity: McpIdentity, connector: AgentConnector): Promise<ToolListing> {
  const list = (): Promise<RemoteServer> =>
    withCredential(deps, identity, connector.id, async (target) => {
      const server = await listRemoteServer(target.url, target.auth, deadlineFetch(deps.fetch, LIST_DEADLINE_MS));
      return { tools: publicTools(server.tools, target.secret), icons: publicIcons(server.icons, target.secret), events: publicEvents(server.events, target.secret) };
    }, connector.assigned.connector);
  return deps.toolLists.refresh(connector.id, list, (err) => {
    const failure = failureOf(err, connector.name);
    return failure.code === 'not_found' ? { code: 'unavailable', message: `Metro could not use ${connector.name} right now. Try again in a few minutes.` } : { code: failure.code, message: failure.message };
  });
}

function viewOf(listing: ToolListing): ConnectorListing {
  const failure = listing.failure !== null && listing.failedAt >= listing.listedAt ? listing.failure : null;
  if (listing.tools !== null) return { status: 'ok', tools: listing.tools, icons: listing.icons, listedAt: listing.listedAt, ...(failure === null ? {} : { error: failure.message }) };
  if (failure === null) return { status: 'listing', tools: [], icons: [] };
  return { status: failure.code === 'signin' ? 'signin' : 'unavailable', tools: [], icons: [], error: failure.message };
}

async function within(work: Promise<ToolListing>, ms: number): Promise<ToolListing | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      resolve(null);
    }, ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

interface ListingWait {
  waitMs?: number;
  fresh?: boolean;
}

async function viewAfter(deps: McpDeps, known: ToolListing, running: Promise<ToolListing>, wait: ListingWait, name: string): Promise<ConnectorListing> {
  if (known.tools !== null && wait.fresh !== true) return viewOf(known);
  const done = await within(running, wait.waitMs ?? deps.listWaitMs);
  if (done !== null) return viewOf(done);
  return known.tools !== null ? viewOf(known) : { status: 'listing', tools: [], icons: [], error: `Metro is still reading the tools of ${name}. Try again in a moment.` };
}

export async function connectorListing(deps: McpDeps, identity: McpIdentity, connector: AgentConnector, wait: ListingWait = {}): Promise<ConnectorListing> {
  const known = await deps.toolLists.read(connector.id);
  if (deps.toolLists.fresh(known) || deps.toolLists.paused(known)) return viewOf(known);
  const running = refresh(deps, identity, connector);
  running.catch((err: unknown) => {
    log.warn({ connector: connector.id, err: errMsg(err) }, 'mcp: a tool list refresh failed');
  });
  return { ...(await viewAfter(deps, known, running, wait, connector.name)), relisted: true };
}
