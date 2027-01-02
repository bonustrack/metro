import { type ReactNode, useContext, useEffect, useLayoutEffect, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { addServer, probeServer } from '@metro-labs/client/api/servers';
import { fetchOrganizations, switchOrganization } from '@metro-labs/client/api/auth';
import { currentOrganization, routedOrganization } from '@metro-labs/client/auth/org-route';
import { hostHash, hostTarget } from '@metro-labs/client/auth/host-link';
import { namedSegment } from '@metro-labs/client/auth/org-segment';
import { looksLikeHost, setCurrentServer, storedServerId } from '@metro-labs/client/auth/daemon';
import { routeHash } from '@metro-labs/client/route';
import { selectionProject, type Selection } from '@metro-labs/client/selection';
import { location } from '@metro-labs/client/platform';
import { Notice } from './Notice.js';
import { AppShell } from './shell/AppShell.js';
import { AgentScreen } from './agent/AgentScreen.js';
import { RemoteAgentScreen } from './remote/RemoteAgentScreen.js';
import { Loading } from './Loading.js';
import { Beside } from '../lib/beside.js';
import { refreshServers, useServersQuery } from '../lib/queries.js';
import { go } from '../lib/nav.js';
import { useRoutedOrganization } from '../lib/routed-organization.js';
import { gateFailureText } from '../lib/approval-page.js';
import { isFocusPage } from '../lib/focus-pages.js';
import { useStartWhenGone } from '../lib/reopen-screen.js';

async function openHost(host: string, client: QueryClient): Promise<string> {
  const [organizations, status] = await Promise.all([fetchOrganizations(), probeServer(host)]);
  const hash = location().hash();
  const target = hostTarget(organizations, host, status.owner, currentOrganization());
  if (target.kind === 'foreign') throw new Error('it belongs to an organization you are not a member of');
  if (target.kind === 'listed') return hostHash(hash, `${target.organization}/${target.agent}`);
  if (target.organization !== null && target.organization !== currentOrganization()) await switchOrganization(target.organization);
  const server = await addServer(host.toLowerCase());
  await refreshServers(client);
  return hostHash(hash, namedSegment(server.id, server.slug));
}

function HostRedirect({ host }: { host: string }): ReactNode {
  const client = useQueryClient();
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    openHost(host, client)
      .then((hash) => {
        location().replace(hash);
      })
      .catch((err: unknown) => {
        setFailed(err instanceof Error ? err.message : 'Could not keep this server.');
      });
  }, [host, client, attempt]);
  if (failed !== null)
    return (
      <Notice
        text={`${host} could not be added to your agents: ${failed}`}
        onRetry={() => {
          setFailed(null);
          setAttempt((n) => n + 1);
        }}
        retryLabel="Try again"
      />
    );
  return <Loading />;
}

const listsNow = ({ data, error, isFetchedAfterMount, isStale }: ReturnType<typeof useServersQuery>): boolean => data !== undefined && error === null && (isFetchedAfterMount || !isStale);

function ListedServer({ id, selection, onLock }: { id: string; selection: Selection; onLock: () => void }): ReactNode {
  const servers = useServersQuery();
  const { data, error, isPending, refetch } = servers;
  const server = data?.find((s) => s.id === id || s.slug === id);
  const [ready, setReady] = useState<string | null>(null);
  const beside = useContext(Beside);
  useLayoutEffect(() => {
    if (beside) {
      setReady(server?.id ?? null);
      return undefined;
    }
    setCurrentServer(server === undefined ? null : { id: server.id, host: server.host });
    setReady(server?.id ?? null);
    return () => {
      setCurrentServer(null);
    };
  }, [beside, server?.id, server?.host]);
  useStartWhenGone(selection, server === undefined && listsNow(servers));
  if (isPending) return <Loading />;
  if (error !== null)
    return (
      <Notice
        text="Could not read your agents from metro.box."
        onRetry={() => {
          refetch().catch(() => undefined);
        }}
        retryLabel="Try again"
      />
    );
  if (server === undefined) return <Notice text="This agent is not in your list." onRetry={onLock} retryLabel="Log in with another account" />;
  if (ready !== server.id) return <Loading />;
  if (server.kind === 'remote') return <RemoteAgentScreen server={server} selection={selection} />;
  return <AgentScreen server={server} selection={selection} onLock={onLock} />;
}

export function ServerGate({ selection, onLock }: { selection: Selection; onLock: () => void }): ReactNode {
  const project = selectionProject(selection) ?? storedServerId();
  useEffect(() => {
    if (project === null) go({ kind: 'servers' });
  }, [project]);
  if (project === null) return null;
  if (looksLikeHost(project)) return <HostRedirect host={project} />;
  return <ListedServer id={project} selection={selection} onLock={onLock} />;
}

const GLOBAL_KINDS = new Set<Selection['kind']>(['settings', 'admin', 'admin-users', 'admin-organizations', 'admin-agents', 'admin-user', 'admin-organization']);

export function OrganizationGate({ selection, onLock, children }: { selection: Selection; onLock: () => void; children: ReactNode }): ReactNode {
  const wanted = routedOrganization();
  const { mismatch, failure, retry } = useRoutedOrganization(wanted, onLock);
  useEffect(() => {
    if (GLOBAL_KINDS.has(selection.kind) || mismatch) return;
    const wantedHash = routeHash(selection);
    if (location().hash() !== wantedHash) location().replace(wantedHash);
  }, [selection, mismatch]);
  if (failure !== null)
    return <Notice text={gateFailureText(selection.kind, failure)} onRetry={failure.refused ? onLock : retry} retryLabel={failure.refused ? 'Log in with another account' : 'Try again'} />;
  if (mismatch) return isFocusPage(selection) ? <Loading /> : <AppShell selection={selection} onLock={onLock} bare><Loading /></AppShell>;
  return children;
}
