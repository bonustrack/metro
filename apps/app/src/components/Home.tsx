import { type ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { fetchClaudeProjects } from '@metro-labs/client/api/claude';
import { chatApprovals, type AccountGroup } from '@metro-labs/client/api/accounts';
import { serverLabel } from '@metro-labs/client/api/servers';
import type { StationsView } from '@metro-labs/client/api/client';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { routeHash } from '@metro-labs/client/route';
import { Groups } from './ui/Group.js';
import { ErrorState } from './ui/ErrorState.js';
import { WithRail } from './ui/Layout.js';
import { StateBlock } from './ui/StateBlock.js';
import { ApprovalCardView, type ApprovalContext } from './home/ApprovalCard.js';
import { AtAGlance } from './home/Glance.js';
import { RightNow, RightNowSkeleton } from './home/RightNow.js';
import { SetupChecklist, useWrote } from './home/SetupChecklist.js';
import { ChannelAlerts } from './home/ChannelAlerts.js';
import { ConnectorActivity } from './home/ConnectorActivity.js';
import { GatewayActivity } from './home/GatewayActivity.js';
import { rightNow } from '../lib/right-now.js';
import { settledSetup, type Setup } from '../lib/setup-steps.js';
import { useBoxApprovals } from '../lib/agent-status.js';
import { useLinkWords } from '../lib/auto-enroll.js';
import { outdatedLine, useOutdatedProvider } from '../lib/outdated-provider.js';
import { queryError, useBoxQuery, useClaudeSessionQuery, useModeQuery, useServersQuery, useStationsQuery } from '../lib/queries.js';
import { useModelQuery, useOrgModelsQuery } from '../lib/model-queries.js';
import { useDocumentTitle } from '../lib/title.js';
import { useIsNarrow } from '../lib/media.js';

const CARD_GAP = 16;

function useAgentName(fallback: string | undefined): { name: string; serverId: string | null } {
  const servers = useServersQuery();
  const here = currentServer();
  const server = servers.data?.find((s) => s.id === here?.id);
  if (server !== undefined) return { name: serverLabel(server), serverId: server.id };
  return { name: fallback === undefined || fallback === '' ? 'This agent' : fallback, serverId: here?.id ?? null };
}

function useSettledSteps(name: string, project: string, stations: UseQueryResult<StationsView>): Setup | undefined {
  const model = useModelQuery();
  const projects = useBoxQuery('claude-projects', fetchClaudeProjects, { staleTime: 60_000, retry: false });
  const mode = useModeQuery();
  const org = useOrgModelsQuery();
  const outdated = useOutdatedProvider();
  const link = useLinkWords(model.data?.sync)?.line ?? (outdated === null ? null : outdatedLine(outdated));
  const conversations = projects.data?.reduce((sum, one) => sum + one.sessions, 0);
  const input = { name, project, model: model.data, groups: stations.data?.groups, conversations, link, chatApprovals: chatApprovals(mode.data?.version) };
  return settledSetup(input, [stations, model, projects, mode, org]);
}

function useSetup(name: string, project: string, stations: UseQueryResult<StationsView>): Setup | undefined {
  const setup = useSettledSteps(name, project, stations);
  const view = stations.data;
  const wrote = useWrote(setup?.open ?? null, view?.agent?.id ?? '', view?.groups ?? []);
  return wrote === undefined ? undefined : setup;
}

function Approvals({ project, context }: { project: string; context: ApprovalContext }): ReactNode {
  const { data, error, refetch } = useBoxApprovals();
  const approvals = data ?? [];
  if (approvals.length === 0 && error === null) return null;
  return (
    <Column gap={CARD_GAP}>
      {error === null ? null : <ErrorState title="Could not check for new approvals" text={queryError(error, 'The agent did not answer.')} onRetry={refetch} />}
      {approvals.map((approval) => (
        <ApprovalCardView key={approval.id} approval={approval} context={context} details={{ kind: 'approval', project, id: approval.id }} />
      ))}
    </Column>
  );
}

const openSetup = (setup: Setup | undefined): boolean => setup !== undefined && setup.open !== null;

function NowSection({ project, setup }: { project: string; setup: Setup | undefined }): ReactNode {
  const { data: session, error } = useClaudeSessionQuery();
  if (session === undefined && error !== null) return null;
  if (session === undefined || setup === undefined) return openSetup(setup) ? null : <RightNowSkeleton project={project} />;
  if (openSetup(setup) && rightNow(session, Date.now()).active === 0) return null;
  return <RightNow session={session} project={project} />;
}

interface HomeFrameProps {
  project: string;
  name: string;
  serverId: string | null;
  groups: AccountGroup[] | null | undefined;
  now: ReactNode;
  setup: ReactNode;
}

function HomeFrame({ project, name, serverId, groups, now, setup }: HomeFrameProps): ReactNode {
  const narrow = useIsNarrow();
  return (
    <>
      {now}
      {setup}
      {serverId === null ? null : <GatewayActivity agent={serverId} href={routeHash({ kind: 'model', project })} />}
      {serverId === null ? null : <ConnectorActivity agent={serverId} />}
      {narrow ? <AtAGlance project={project} serverId={serverId} groups={groups} name={name} /> : null}
    </>
  );
}

function groupsOf(view: StationsView | undefined, error: Error | null): AccountGroup[] | null | undefined {
  if (view !== undefined) return view.groups;
  return error === null ? undefined : null;
}

function GlanceRail({ project, name, serverId }: { project: string; name: string; serverId: string | null }): ReactNode {
  const stations = useStationsQuery();
  const narrow = useIsNarrow();
  if (narrow || (stations.data !== undefined && stations.data.agent === undefined)) return null;
  return <AtAGlance project={project} serverId={serverId} groups={groupsOf(stations.data, stations.error)} name={name} rail />;
}

function HomeState({ project, name, serverId }: { project: string; name: string; serverId: string | null }): ReactNode {
  const stations = useStationsQuery();
  const setup = useSetup(name, project, stations);
  const view = stations.data;
  const agent = view?.agent;
  if (view !== undefined && agent === undefined) return <StateBlock spinner title={`${name} is getting ready`} text="Its agent shows here within seconds." />;
  const now = view === undefined && stations.error !== null ? <ErrorState title={`Could not load ${name}`} text={queryError(stations.error, 'The agent did not answer.')} onRetry={stations.refetch} /> : <NowSection project={project} setup={setup} />;
  const checklist = view === undefined || agent === undefined ? null : <SetupChecklist setup={setup} agentId={agent.id} groups={view.groups} />;
  return <HomeFrame project={project} name={name} serverId={serverId} groups={groupsOf(view, stations.error)} now={now} setup={checklist} />;
}

function approvalContext(view: StationsView | undefined, error: Error | null): ApprovalContext {
  return { agentId: view?.agent?.id ?? '', groups: view?.groups ?? [], tools: view?.tools ?? {}, pending: view === undefined && error === null };
}

export function Home({ project }: { project: string }): ReactNode {
  const stations = useStationsQuery();
  const { name, serverId } = useAgentName(stations.data?.agent?.name);
  useDocumentTitle(name);
  const context = approvalContext(stations.data, stations.error);
  return (
    <WithRail rail={<GlanceRail project={project} name={name} serverId={serverId} />}>
      <Groups>
        <Approvals project={project} context={context} />
        <ChannelAlerts project={project} agent={serverId} groups={context.groups} />
        <HomeState project={project} name={name} serverId={serverId} />
      </Groups>
    </WithRail>
  );
}
