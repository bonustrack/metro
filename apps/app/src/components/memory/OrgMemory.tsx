import { type ReactNode, useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { activeAccount } from '@metro-labs/client/auth/account';
import type { OrgMemoryActivity } from '@metro-labs/client/api/memory-usage';
import type { Server } from '@metro-labs/client/api/servers';
import type { UsageDays } from '@metro-labs/client/api/skill-usage';
import { CallTiles } from '../activity/CallTiles.js';
import { TabRoot } from '../shell/TabRoot.js';
import { Dimmed, UsageTitle } from '../skills/UsageParts.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Groups } from '../ui/Group.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { ReadsAndWrites } from './MemoryUsage.js';
import { ByAgent, MostRead, NotRead } from './OrgMemoryGroups.js';
import { mayAddAgent } from '../../lib/launch-steps.js';
import { useOrgMemoryUsageQuery } from '../../lib/memory-queries.js';
import { NOTE_READS_DAYS } from '../../lib/memory-usage.js';
import { useIsNarrow } from '../../lib/media.js';
import { go } from '../../lib/nav.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { ORG_MEMORY_EMPTY, orgEverRead, orgNoReadsWords, orgTiles } from '../../lib/org-memory.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

interface Loaded {
  usage: OrgMemoryActivity;
  dim: boolean;
  servers: readonly Server[] | undefined;
  days: UsageDays;
  onDays: (days: UsageDays) => void;
}

function NoNotes(): ReactNode {
  const action = mayAddAgent(activeAccount()?.role) ? { label: 'Add an agent', onPress: () => { go({ kind: 'launch' }); } } : undefined;
  return <StateBlock icon="documentText" title="No notes yet" text={ORG_MEMORY_EMPTY} action={action} />;
}

function Activity({ usage, dim, days, onDays }: Omit<Loaded, 'servers'>): ReactNode {
  return (
    <Column gap={16}>
      <UsageTitle label="Reads and writes" days={days} onDays={onDays} />
      <Dimmed dim={dim}>
        <Column gap={32}>
          <CallTiles tiles={orgTiles(usage)} />
          <ReadsAndWrites perDay={usage.perDay} reads={usage.reads} writes={usage.writes} days={usage.days} noReads={orgNoReadsWords(usage)} />
        </Column>
      </Dimmed>
    </Column>
  );
}

function Overview(props: Loaded): ReactNode {
  const narrow = useIsNarrow();
  const { usage, servers, dim } = props;
  if (usage.notes === 0) return <NoNotes />;
  const byAgent = (
    <Dimmed dim={dim}>
      <ByAgent usage={usage} servers={servers} />
    </Dimmed>
  );
  return (
    <Groups>
      {narrow ? byAgent : null}
      <Activity usage={usage} dim={dim} days={props.days} onDays={props.onDays} />
      {narrow ? null : byAgent}
      {usage.mostRead.length === 0 && !orgEverRead(usage) ? null : (
        <Dimmed dim={dim}>
          <Groups>
            <MostRead usage={usage} servers={servers} />
            <NotRead usage={usage} servers={servers} />
          </Groups>
        </Dimmed>
      )}
    </Groups>
  );
}

function Failed({ query }: { query: UseQueryResult<OrgMemoryActivity> }): ReactNode {
  return <ErrorState title="Could not load how the memory is used" text={queryError(query.error, 'Metro did not answer.')} onRetry={query.refetch} />;
}

function Body(): ReactNode {
  const [days, setDays] = useState<UsageDays>(NOTE_READS_DAYS);
  const usage = useOrgMemoryUsageQuery(days);
  const servers = useServersQuery();
  const data = usage.data;
  if (data === undefined && usage.error !== null) return <Failed query={usage} />;
  if (data === undefined || (servers.data === undefined && servers.error === null)) return <RowsSkeleton rows={4} leading={false} trailing={false} />;
  return <Overview usage={data} dim={usage.isPlaceholderData} servers={servers.data} days={days} onDays={setDays} />;
}

export function OrgMemoryPage(): ReactNode {
  const scope = useConnectorScope();
  useDocumentTitle('Memory');
  return (
    <TabRoot title="Memory">
      <Body key={scope} />
    </TabRoot>
  );
}
