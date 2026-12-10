import { type ReactNode, useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { activeAccount } from '@metro-labs/client/auth/account';
import type { MemoryStore } from '@metro-labs/client/api/memory-stores';
import type { OrgMemoryActivity } from '@metro-labs/client/api/memory-usage';
import type { Server } from '@metro-labs/client/api/servers';
import type { UsageDays } from '@metro-labs/client/api/skill-usage';
import { CallTiles, CallTilesSkeleton } from '../activity/CallTiles.js';
import { TabRoot } from '../shell/TabRoot.js';
import { Dimmed, UsageTitle } from '../skills/UsageParts.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Groups } from '../ui/Group.js';
import { RoundButton } from '../ui/RoundButton.js';
import { Skeleton, SkeletonBlock } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { ROUND_BUTTON_SIZE } from '../ui/sizes.js';
import { ReadsAndWrites, ReadsAndWritesSkeleton } from './MemoryUsage.js';
import { OrgCollections, OrgCollectionsSkeleton, type CollectionActivity } from './Collections.js';
import { ReadGroups, ReadGroupsSkeleton } from './OrgMemoryGroups.js';
import { StoreFormModal } from './StoreForm.js';
import { mayAddAgent } from '../../lib/launch-steps.js';
import { useMemoryStoresQuery, useOrgMemoryUsageQuery } from '../../lib/memory-queries.js';
import { isPending } from '../../lib/memory-stores.js';
import { NOTE_READS_DAYS } from '../../lib/memory-usage.js';
import { useIsNarrow } from '../../lib/media.js';
import { go } from '../../lib/nav.js';
import { useConnectorScope } from '../../lib/org-connector-queries.js';
import { ORG_MEMORY_EMPTY, ORG_TILE_LABELS, orgNoReadsWords, orgTileDetails, orgTiles } from '../../lib/org-memory.js';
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

type Days = Pick<Loaded, 'days' | 'onDays'>;

type Stores = MemoryStore[] | null | undefined;

const isAdmin = (): boolean => activeAccount()?.role === 'admin';

const nothingSharedIn = (stores: Stores): boolean => !isAdmin() && Array.isArray(stores) && stores.length === 0;

const showsNoNotes = (stores: Stores): boolean => isAdmin() || (stores !== undefined && !nothingSharedIn(stores));

function withoutNotes(usage: OrgMemoryActivity | undefined, stores: Stores): boolean {
  if (usage !== undefined) return usage.notes === 0;
  return Array.isArray(stores) && stores.every((store) => store.notes === 0);
}

const activityOf = (usage: UseQueryResult<OrgMemoryActivity>): CollectionActivity | null => (usage.data === undefined ? null : { agents: usage.data.agents, dim: usage.isPlaceholderData });

function NoNotes(): ReactNode {
  const admin = mayAddAgent(activeAccount()?.role);
  const action = admin ? { label: 'Add an agent', onPress: () => { go({ kind: 'launch' }); } } : undefined;
  return <StateBlock icon="documentText" title="No notes yet" text={admin ? ORG_MEMORY_EMPTY : MEMBER_EMPTY} action={action} />;
}

function EmptyOverview({ collections, noNotes }: { collections: ReactNode; noNotes: boolean }): ReactNode {
  return (
    <Groups>
      {collections}
      {noNotes ? <NoNotes /> : null}
    </Groups>
  );
}

function ActivityFrame({ days, onDays, dim, tiles, charts }: Days & { dim: boolean; tiles: ReactNode; charts: ReactNode }): ReactNode {
  return (
    <Column gap={16}>
      <UsageTitle label="Reads and writes" days={days} onDays={onDays} />
      <Dimmed dim={dim}>
        <Column gap={32}>
          {tiles}
          {charts}
        </Column>
      </Dimmed>
    </Column>
  );
}

function Activity({ usage, dim, days, onDays }: Omit<Loaded, 'servers' | 'collections' | 'nothingShared'>): ReactNode {
  const charts = <ReadsAndWrites perDay={usage.perDay} reads={usage.reads} writes={usage.writes} days={usage.days} noReads={orgNoReadsWords(usage)} />;
  return <ActivityFrame days={days} onDays={onDays} dim={dim} tiles={<CallTiles tiles={orgTiles(usage)} />} charts={charts} />;
}

function ActivityPending({ days, onDays }: Days): ReactNode {
  const tiles = (
    <Skeleton>
      <CallTilesSkeleton labels={ORG_TILE_LABELS} details={orgTileDetails(days)} />
    </Skeleton>
  );
  return <ActivityFrame days={days} onDays={onDays} dim={false} tiles={tiles} charts={<ReadsAndWritesSkeleton />} />;
}

function OverviewFrame({ activity, collections, children }: { activity: ReactNode; collections: ReactNode; children?: ReactNode }): ReactNode {
  const narrow = useIsNarrow();
  return (
    <Groups>
      {narrow ? collections : null}
      {activity}
      {narrow ? null : collections}
      {children}
    </Groups>
  );
}

function Overview(props: Loaded): ReactNode {
  const { usage, servers, dim, collections } = props;
  if (usage.notes === 0) return <EmptyOverview collections={collections} noNotes={!props.nothingShared} />;
  return (
    <OverviewFrame activity={<Activity usage={usage} dim={dim} days={props.days} onDays={props.onDays} />} collections={collections}>
      <ReadGroups usage={usage} servers={servers} dim={dim} />
    </OverviewFrame>
  );
}

interface PendingProps extends Days {
  usage: OrgMemoryActivity | undefined;
  stores: Stores;
  collections: ReactNode;
}

function OverviewPending({ usage, stores, collections, days, onDays }: PendingProps): ReactNode {
  if (withoutNotes(usage, stores)) return <EmptyOverview collections={collections} noNotes={showsNoNotes(stores)} />;
  return (
    <OverviewFrame activity={<ActivityPending days={days} onDays={onDays} />} collections={collections}>
      <ReadGroupsSkeleton usage={usage} stores={stores} />
    </OverviewFrame>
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
  const failed = data === undefined && usage.error !== null;
  const waiting = isPending(stores) || isPending(servers) || isPending(usage);
  const collections = waiting ? (
    <OrgCollectionsSkeleton stores={stores.data} servers={servers.data} values={!failed} onNew={onNew} />
  ) : (
    <OrgCollections query={stores} onNew={onNew} servers={servers.data} activity={activityOf(usage)} />
  );
  if (failed)
    return (
      <Groups>
        <Failed query={usage} />
        {collections}
      </Groups>
    );
  if (waiting || data === undefined) return <OverviewPending usage={data} stores={stores.data} collections={collections} days={days} onDays={setDays} />;
  return <Overview nothingShared={nothingSharedIn(stores.data)} usage={data} dim={usage.isPlaceholderData} servers={servers.data} days={days} onDays={setDays} collections={collections} />;
}

function NewButton({ onNew }: { onNew: () => void }): ReactNode {
  const stores = useMemoryStoresQuery();
  if (!isAdmin()) return null;
  if (isPending(stores)) return <SkeletonBlock width={ROUND_BUTTON_SIZE} height={ROUND_BUTTON_SIZE} radius={ROUND_BUTTON_SIZE / 2} />;
  if (!Array.isArray(stores.data)) return null;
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
