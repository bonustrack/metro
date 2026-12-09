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
import { RoundButton } from '../ui/RoundButton.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { ReadsAndWrites } from './MemoryUsage.js';
import { OrgCollections } from './Collections.js';
import { MostRead, NotRead } from './OrgMemoryGroups.js';
import { StoreFormModal } from './StoreForm.js';
import { mayAddAgent } from '../../lib/launch-steps.js';
import { useMemoryStoresQuery, useOrgMemoryUsageQuery } from '../../lib/memory-queries.js';
import { isPending } from '../../lib/memory-stores.js';
import { NOTE_READS_DAYS } from '../../lib/memory-usage.js';
import { useIsNarrow } from '../../lib/media.js';
import { go } from '../../lib/nav.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { ORG_MEMORY_EMPTY, orgEverRead, orgNoReadsWords, orgTiles } from '../../lib/org-memory.js';
import { queryError, useServersQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';

const MEMBER_EMPTY = 'No note in the collections shared with you yet.';

interface Loaded {
  nothingShared: boolean;
  usage: OrgMemoryActivity;
  dim: boolean;
  servers: readonly Server[] | undefined;
  days: UsageDays;
  onDays: (days: UsageDays) => void;
  collections: ReactNode;
}

function NoNotes(): ReactNode {
  const admin = mayAddAgent(activeAccount()?.role);
  const action = admin ? { label: 'Add an agent', onPress: () => { go({ kind: 'launch' }); } } : undefined;
  return <StateBlock icon="documentText" title="No notes yet" text={admin ? ORG_MEMORY_EMPTY : MEMBER_EMPTY} action={action} />;
}

function Activity({ usage, dim, days, onDays }: Omit<Loaded, 'servers' | 'collections' | 'nothingShared'>): ReactNode {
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
  const { usage, servers, dim, collections } = props;
  if (usage.notes === 0)
    return (
      <Groups>
        {collections}
        {props.nothingShared ? null : <NoNotes />}
      </Groups>
    );
  return (
    <Groups>
      {narrow ? collections : null}
      <Activity usage={usage} dim={dim} days={props.days} onDays={props.onDays} />
      {narrow ? null : collections}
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

function Body({ onNew }: { onNew: () => void }): ReactNode {
  const [days, setDays] = useState<UsageDays>(NOTE_READS_DAYS);
  const usage = useOrgMemoryUsageQuery(days);
  const servers = useServersQuery();
  const stores = useMemoryStoresQuery();
  const data = usage.data;
  const activity = data === undefined ? null : { agents: data.agents, dim: usage.isPlaceholderData };
  const collections = <OrgCollections query={stores} onNew={onNew} servers={servers.data} activity={activity} />;
  if (isPending(stores) || (data === undefined && usage.error === null) || isPending(servers)) return <RowsSkeleton rows={4} leading={false} trailing={false} />;
  if (data === undefined)
    return (
      <Groups>
        <Failed query={usage} />
        {collections}
      </Groups>
    );
  const nothingShared = activeAccount()?.role !== 'admin' && Array.isArray(stores.data) && stores.data.length === 0;
  return <Overview nothingShared={nothingShared} usage={data} dim={usage.isPlaceholderData} servers={servers.data} days={days} onDays={setDays} collections={collections} />;
}

function NewButton({ onNew }: { onNew: () => void }): ReactNode {
  const stores = useMemoryStoresQuery();
  if (activeAccount()?.role !== 'admin' || !Array.isArray(stores.data)) return null;
  return <RoundButton label="New collection" icon="plus" onPress={onNew} />;
}

export function OrgMemoryPage(): ReactNode {
  const scope = useConnectorScope();
  const [creating, setCreating] = useState(false);
  const onNew = (): void => { setCreating(true); };
  useDocumentTitle('Memory');
  return (
    <TabRoot title="Memory" action={<NewButton onNew={onNew} />}>
      <Body key={scope} onNew={onNew} />
      {creating ? <StoreFormModal onClose={() => { setCreating(false); }} /> : null}
    </TabRoot>
  );
}
