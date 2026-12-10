import { type ReactNode } from 'react';
import { serverLabel } from '@metro-labs/client/api/servers';
import { currentServer } from '@metro-labs/client/auth/daemon';
import type { SkillHome } from '@metro-labs/client/export/transfer';
import { AgentDeepPage } from '../agent/AgentDeepPage.js';
import { ExportSection, ExportSectionSkeleton } from '../ExportAgent.js';
import { ImportSection, ImportSectionSkeleton } from '../ImportAgent.js';
import { isSkillAdmin } from '../skills/SkillList.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Groups } from '../ui/Group.js';
import { Skeleton } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { queryError, useServersQuery, useStationsQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const LEAD = 'A .metro file holds chats, skills, memory and conversations, locked with a passphrase.';

function useAgentLabel(): string | null {
  const servers = useServersQuery().data;
  const here = currentServer();
  const server = servers?.find((s) => s.id === here?.id);
  return server === undefined ? null : serverLabel(server);
}

function useSkillHome(): SkillHome | null {
  const server = currentServer();
  return server === null ? null : { agent: server.id, admin: isSkillAdmin() };
}

function SectionsSkeleton(): ReactNode {
  return (
    <Skeleton>
      <Groups>
        <ExportSectionSkeleton />
        <ImportSectionSkeleton />
      </Groups>
    </Skeleton>
  );
}

function Sections(): ReactNode {
  const stations = useStationsQuery();
  const label = useAgentLabel();
  const home = useSkillHome();
  const agent = stations.data?.agent;
  if (stations.error !== null) return <ErrorState title="Could not read the agent" text={queryError(stations.error, 'The agent did not answer.')} onRetry={stations.refetch} />;
  if (stations.data === undefined || home === null) return <SectionsSkeleton />;
  if (agent === undefined) return <StateBlock spinner title="Getting ready" text="The agent shows here within seconds." />;
  const portable = { id: agent.id, name: label ?? agent.name };
  return (
    <>
      <ExportSection agent={portable} home={home} />
      <ImportSection agent={portable} home={home} />
    </>
  );
}

export function BackupPage({ project }: { project: string }): ReactNode {
  useDocumentTitle('Backup');
  return (
    <AgentDeepPage project={project} tab="settings" trail={[{ label: 'Backup' }]} title="Backup" subtitle={LEAD}>
      <Sections />
    </AgentDeepPage>
  );
}
