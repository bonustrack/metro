import { useEffect, useState } from 'react';
import { useQueries, useQueryClient, type QueryClient, type UseQueryResult } from '@tanstack/react-query';
import type { ModelAlert } from '@metro-labs/client/api/agent-alerts';
import { chatApprovals } from '@metro-labs/client/api/accounts';
import type { RemoteApproval } from '@metro-labs/client/api/agent-keys';
import { approvalCard, type ApprovalCard } from '@metro-labs/client/api/approval-card';
import type { Approval } from '@metro-labs/client/api/approvals';
import type { StationsView } from '@metro-labs/client/api/client';
import type { AgentSessions } from '@metro-labs/client/api/agent-sessions';
import type { ClaudeSessionStatus } from '@metro-labs/client/api/claude-box';
import { fetchInstanceView } from '@metro-labs/client/api/launch';
import type { ModelSettings } from '@metro-labs/client/api/model';
import { channelTrouble, type ChannelTrouble } from '@metro-labs/client/api/pair-again';
import { boxesOf, isRemote, serverLabel, type BoxServer, type RemoteServer, type Server, type ServerStatus } from '@metro-labs/client/api/servers';
import { baseFromSegment } from '@metro-labs/client/auth/daemon';
import { agentLine, orderAgents, remoteLine, type AgentLine } from './agent-line.js';
import { useApprovalLists, waitingCount } from './agent-status.js';
import { useApprovalTitles } from './approval-connector.js';
import { useModelAlerts, type AlertLookup } from './model-alert-query.js';
import { approvalAsk, namedConnector, remoteConnector, type NamedConnector } from './approval-note.js';
import { useOrgConnectorsQuery } from './org-connector-queries.js';
import { useServerStatuses } from './queries.js';
import { useConnectorCounts, useRemoteApprovalLists } from './remote-agents.js';
import { conversationCount, sessionsKey, type SessionsRead } from './session-source.js';
import { setupOf, type Setup } from './setup-steps.js';
import { stillBooting } from './use-launch.js';
import { useNow } from './use-now.js';

const BOOT_POLL_MS = 20_000;
const CLOCK_MS = 30_000;

export interface AgentRow {
  server: Server;
  name: string;
  line: AgentLine;
  waiting: number;
  status: ServerStatus | undefined;
  trouble: ChannelTrouble | null;
  alert: ModelAlert | null;
}

const CACHED = ['claude-session', 'model', 'stations'].map((name) => `["${name}",`);
const SESSIONS = '"agent-sessions"';

const watched = (hash: string): boolean => hash.includes(SESSIONS) || CACHED.some((prefix) => hash.startsWith(prefix));

function useCacheChanges(): QueryClient {
  const client = useQueryClient();
  const [, setVersion] = useState(0);
  useEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        if (event.type === 'updated' && watched(event.query.queryHash)) setVersion((v) => v + 1);
      }),
    [client],
  );
  return client;
}

const cached = <T>(client: QueryClient, name: string, servers: BoxServer[]): (T | undefined)[] =>
  servers.map((server) => client.getQueryData<T>([name, baseFromSegment(server.host)]));

function useBooting(servers: BoxServer[], statuses: UseQueryResult<ServerStatus>[]): (string | null)[] {
  const booting = servers.map((server, i) => statuses[i]?.data?.state === 'offline' && stillBooting(server));
  const views = useQueries({
    queries: servers.map((server, i) => ({
      queryKey: ['launch-instance', server.id],
      queryFn: () => fetchInstanceView(server.id),
      enabled: booting[i] === true,
      refetchInterval: BOOT_POLL_MS,
      retry: false,
    })),
  });
  return views.map((view, i) => (booting[i] === true ? view.data?.state ?? 'starting' : null));
}

const sessionsOf = (client: QueryClient, servers: BoxServer[]): SessionsRead[] =>
  servers.map((server) => {
    const state = client.getQueryState<AgentSessions>(sessionsKey(server.id));
    return { data: state?.data, error: state?.error ?? null };
  });

const unread = (sessions: SessionsRead | undefined): boolean => sessions === undefined || (sessions.data === undefined && sessions.error === null);

function knownSetup(name: string, model: ModelSettings | undefined, stations: StationsView | undefined, sessions: SessionsRead | undefined, status: ServerStatus | undefined): Setup | null {
  if (model === undefined || stations === undefined || unread(sessions)) return null;
  return setupOf({ name, project: '', model, groups: stations.groups, conversations: conversationCount(sessions?.data), chatApprovals: chatApprovals(status?.version) });
}

const keyedApproval = (approval: Approval | undefined): boolean => approval !== undefined && approvalCard(approval).connector !== null;

const namedOf = (card: ApprovalCard | null, agent: string | null, read: Parameters<typeof namedConnector>[2]): NamedConnector | null | undefined =>
  card === null || card.connector === null ? null : namedConnector(card.connector, agent, read);

function useRemoteRows(remotes: RemoteServer[], alertOf: AlertLookup): AgentRow[] {
  const now = useNow(CLOCK_MS);
  const ids = remotes.map((server) => server.id);
  const approvals = useRemoteApprovalLists(ids);
  const counts = useConnectorCounts(ids);
  const pendings = remotes.map((_, i): RemoteApproval[] => {
    const read = approvals[i];
    return read === undefined || read.error !== null ? [] : read.data ?? [];
  });
  const firsts = pendings.map((pending) => pending[0]);
  const items = firsts.map((first) => (first === undefined ? null : { approval: first.approval, card: approvalCard(first.approval) }));
  const named = firsts.map((first) => (first === undefined ? null : remoteConnector(first)));
  const titles = useApprovalTitles(items, named);
  return remotes.map((server, i): AgentRow => {
    const pending = pendings[i] ?? [];
    const card = items[i]?.card ?? null;
    const alert = alertOf(server.id);
    const line = remoteLine(pending.length, card === null ? null : approvalAsk(card, named[i], titles[i]), counts[i] ?? null, alert, now);
    return { server, name: serverLabel(server), line, waiting: pending.length, status: undefined, trouble: null, alert: alert ?? null };
  });
}

export function useAgentRows(servers: Server[]): AgentRow[] {
  const alertOf = useModelAlerts();
  const boxes = useBoxRows(boxesOf(servers), alertOf);
  const remotes = useRemoteRows(servers.filter(isRemote), alertOf);
  return orderAgents([...boxes, ...remotes]);
}

function useBoxRows(servers: BoxServer[], alertOf: AlertLookup): AgentRow[] {
  const now = useNow(CLOCK_MS);
  const hosts = servers.map((server) => server.host);
  const statuses = useServerStatuses(hosts);
  const live = statuses.map((status) => status.data?.state === 'live');
  const approvals = useApprovalLists(hosts, live);
  const booting = useBooting(servers, statuses);
  const client = useCacheChanges();
  const sessions = cached<ClaudeSessionStatus>(client, 'claude-session', servers);
  const models = cached<ModelSettings>(client, 'model', servers);
  const stations = cached<StationsView>(client, 'stations', servers);
  const conversations = sessionsOf(client, servers);
  const counts = servers.map((_, i) => waitingCount(approvals[i], live[i] === true) ?? 0);
  const firsts = servers.map((_, i) => ((counts[i] ?? 0) > 0 ? approvals[i]?.data?.[0] : undefined));
  const connectors = useOrgConnectorsQuery(undefined, firsts.some(keyedApproval));
  const items = firsts.map((first) => (first === undefined ? null : { approval: first, card: approvalCard(first) }));
  const named = items.map((item, i) => namedOf(item?.card ?? null, servers[i]?.id ?? null, connectors));
  const titles = useApprovalTitles(items, named);
  const rows = servers.map((server, i): AgentRow => {
    const name = serverLabel(server);
    const count = counts[i] ?? 0;
    const card = items[i]?.card ?? null;
    const status = statuses[i]?.data;
    const setup = knownSetup(name, models[i], stations[i], conversations[i], status);
    const trouble = channelTrouble(stations[i]?.groups)[0] ?? null;
    const alert = alertOf(server.id);
    const line = agentLine({ status, booting: booting[i] ?? null, waiting: count, ask: card === null ? null : approvalAsk(card, named[i], titles[i]), setup, trouble, session: sessions[i], alert, now });
    return { server, name, line, waiting: count, status, trouble, alert: alert ?? null };
  });
  return rows;
}
