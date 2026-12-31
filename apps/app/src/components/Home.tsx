import { type ReactNode } from 'react';
import { Column } from '@stage-labs/kit/react-native/column';
import { serverLabel } from '@metro-labs/client/api/servers';
import { currentServer } from '@metro-labs/client/auth/daemon';
import { routeHash } from '@metro-labs/client/route';
import { Groups } from './ui/Group.js';
import { ErrorState } from './ui/ErrorState.js';
import { WithRail } from './ui/Layout.js';
import { StateBlock } from './ui/StateBlock.js';
import { ApprovalCardView } from './home/ApprovalCard.js';
import { AtAGlance } from './home/Glance.js';
import { RightNow, RightNowSkeleton } from './home/RightNow.js';
import { SetupChecklist } from './home/SetupChecklist.js';
import { ModelAlertGroup } from './home/ModelAlert.js';
import { RecentConversations } from './home/RecentConversations.js';
import { ConnectorActivity } from './home/ConnectorActivity.js';
import { GatewayActivity } from './home/GatewayActivity.js';
import { rightNow } from '../lib/right-now.js';
import { settledSetup, type Setup } from '../lib/setup-steps.js';
import { useBoxApprovals } from '../lib/agent-status.js';
import { useLinkWords } from '../lib/auto-enroll.js';
import { outdatedLine, useOutdatedProvider } from '../lib/outdated-provider.js';
import { queryError, useAgentQuery, useClaudeSessionQuery, useModeQuery, useServersQuery } from '../lib/queries.js';
import { conversationCount, useConversations } from '../lib/session-source.js';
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

function useSetup(name: string, project: string, serverId: string | null): Setup | undefined {
  const agent = useAgentQuery();
  const model = useModelQuery();
  const sessions = useConversations();
  const mode = useModeQuery();
  const org = useOrgModelsQuery();
  const outdated = useOutdatedProvider();
  const link = useLinkWords(model.data?.sync)?.line ?? (outdated === null ? null : outdatedLine(outdated));
  return settledSetup({ name, project, serverId, model: model.data, conversations: conversationCount(sessions.data), link }, [agent, model, sessions, mode, org]);
}

function Approvals({ project }: { project: string }): ReactNode {
  const { data, error, refetch } = useBoxApprovals();
  const approvals = data ?? [];
  if (approvals.length === 0 && error === null) return null;
  return (
    <Column gap={CARD_GAP}>
      {error === null ? null : <ErrorState title="Could not check for new approvals" text={queryError(error, 'The agent did not answer.')} onRetry={refetch} />}
      {approvals.map((approval) => (
        <ApprovalCardView key={approval.id} approval={approval} details={{ kind: 'approval', project, id: approval.id }} />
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

interface HomeProps {
  project: string;
  name: string;
  serverId: string | null;
}

function GlanceRail({ project, name, serverId }: HomeProps): ReactNode {
  const narrow = useIsNarrow();
  if (useAgentQuery().data === null || narrow) return null;
  return <AtAGlance project={project} serverId={serverId} name={name} rail />;
}

function HomeState({ project, name, serverId }: HomeProps): ReactNode {
  const agent = useAgentQuery();
  const setup = useSetup(name, project, serverId);
  const narrow = useIsNarrow();
  if (agent.data === null) return <StateBlock spinner title={`${name} is getting ready`} text="Its agent shows here within seconds." />;
  const failed = agent.data === undefined && agent.error !== null;
  return (
    <>
      {failed ? <ErrorState title={`Could not load ${name}`} text={queryError(agent.error, 'The agent did not answer.')} onRetry={agent.refetch} /> : <NowSection project={project} setup={setup} />}
      {agent.data === undefined ? null : <SetupChecklist setup={setup} />}
      {serverId === null ? null : <GatewayActivity agent={serverId} href={routeHash({ kind: 'model', project })} />}
      {serverId === null ? null : <ConnectorActivity agent={serverId} />}
      <RecentConversations project={project} />
      {narrow ? <AtAGlance project={project} serverId={serverId} name={name} /> : null}
    </>
  );
}

export function Home({ project }: { project: string }): ReactNode {
  const { name, serverId } = useAgentName(useAgentQuery().data?.name);
  useDocumentTitle(name);
  return (
    <WithRail rail={<GlanceRail project={project} name={name} serverId={serverId} />}>
      <Groups>
        <Approvals project={project} />
        {serverId === null ? null : <ModelAlertGroup project={project} agent={serverId} />}
        <HomeState project={project} name={name} serverId={serverId} />
      </Groups>
    </WithRail>
  );
}
