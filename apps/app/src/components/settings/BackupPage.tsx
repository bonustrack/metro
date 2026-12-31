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
import { queryError, useAgentQuery, useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const LEAD = 'A .metro file holds skills, memory and conversations, locked with a passphrase.';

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
  const agent = useAgentQuery();
  const label = useAgentLabel();
  const home = useSkillHome();
  if (agent.error !== null) return <ErrorState title="Could not read the agent" text={queryError(agent.error, 'The agent did not answer.')} onRetry={agent.refetch} />;
  if (agent.data === undefined || home === null) return <SectionsSkeleton />;
  if (agent.data === null) return <StateBlock spinner title="Getting ready" text="The agent shows here within seconds." />;
  const portable = { id: agent.data.id, name: label ?? agent.data.name };
  return (
    <>
      <ExportSection agent={portable} home={home} />
      <ImportSection home={home} />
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
