import { type ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { storesOf, type MemoryStore } from '@metro-labs/client/api/memory-stores';
import type { AgentMemoryUsage } from '@metro-labs/client/api/memory-usage';
import type { Server } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { routeHash } from '@metro-labs/client/route';
import { Icon } from '../Icon.js';
import { AgentFaceSkeleton, SummaryLine } from '../connectors/AgentFace.js';
import { FileMark, MarkSkeleton } from '../skills/SkillMark.js';
import { Dimmed } from '../skills/UsageParts.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group } from '../ui/Group.js';
import { Item, ItemSkeleton } from '../ui/Item.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { AgentPicture } from './OrgMemoryGroups.js';
import { storeTarget } from '../../lib/memory-place.js';
import { useMemoryStoresQuery } from '../../lib/memory-queries.js';
import { accessParts, COLLECTIONS_EMPTY, COLLECTIONS_MEMBER_NOTE, ownerName, storeLines } from '../../lib/memory-stores.js';
import { agentActivityWords } from '../../lib/org-memory.js';
import { queryError } from '../../lib/queries.js';
import { NotShared } from '../people/NotShared.js';
import { NOT_SHARED_NOTE } from '../../lib/not-shared.js';

const LABEL = 'Collections';
const AGENT_NONE = 'This agent has no other collection yet.';
const AGENT_MEMBER_NOTE = 'Only an admin of the organization adds collections to agents.';

const AGENT_ROWS_PENDING = [
  { title: 104, subtitle: 276 },
  { title: 78, subtitle: 268 },
] as const;

const OWN_ROWS_PENDING = [
  { title: 64, subtitle: 120, detail: 176, value: 128 },
  { title: 92, subtitle: 136, detail: 164, value: 116 },
  { title: 56, subtitle: 112, detail: 184, value: 136 },
] as const;

const SHARED_ROWS_PENDING = [
  { title: 104, subtitle: 148, detail: 168 },
  { title: 128, subtitle: 172, detail: 156 },
  { title: 88, subtitle: 140, detail: 176 },
] as const;

const OWN_ROWS_GUESS = 2;

const isAdmin = (): boolean => activeAccount()?.role === 'admin';

const storeHref = (store: Pick<MemoryStore, 'id'>): string => routeHash(storeTarget(store.id, ''));

const byName = (a: MemoryStore, b: MemoryStore): number => a.name.localeCompare(b.name);

export function CollectionMark(): ReactNode {
  return <FileMark icon="users" />;
}

function Failed({ query }: { query: UseQueryResult<MemoryStore[] | null> }): ReactNode {
  return <ErrorState title="Could not load the collections" text={queryError(query.error, 'Metro did not answer.')} onRetry={query.refetch} />;
}

function AddRow(): ReactNode {
  const palette = useKitPalette();
  return <Item title="Add a collection" subtitle="Choose one in the organization's Memory section" leading={<Icon name="plus" size={ICON_SIZE.md} color={palette.link} />} href={routeHash({ kind: 'org-memory' })} />;
}

function agentNote(given: number, admin: boolean): string | undefined {
  if (!admin) return given === 0 ? NOT_SHARED_NOTE : AGENT_MEMBER_NOTE;
  return given === 0 ? AGENT_NONE : undefined;
}

function AgentCollectionsPending(): ReactNode {
  const admin = isAdmin();
  return (
    <Group label={LABEL} note={agentNote(AGENT_ROWS_PENDING.length, admin)}>
      <Skeleton>
        {AGENT_ROWS_PENDING.map((row) => (
          <ItemSkeleton key={row.title} title={row.title} subtitle={row.subtitle} leading={<CollectionMark />} chevron />
        ))}
      </Skeleton>
      {admin ? <AddRow /> : null}
    </Group>
  );
}

export function AgentCollections({ agent, hideEmpty = false }: { agent: string; hideEmpty?: boolean }): ReactNode {
  const stores = useMemoryStoresQuery();
  if (stores.data === null) return null;
  if (stores.data === undefined && stores.error !== null) return <Failed query={stores} />;
  if (stores.data === undefined) return <AgentCollectionsPending />;
  const admin = isAdmin();
  const given = storesOf(stores.data, agent).sort(byName);
  if (hideEmpty && given.length === 0) return null;
  return (
    <Group label={LABEL} note={agentNote(given.length, admin)}>
      {given.map((store) => {
        const policy = store.agents.find((row) => row.agent === agent)?.policy ?? {};
        return <Item key={store.id} title={store.name} subtitle={<SummaryLine summary={{ kind: 'groups', parts: accessParts(policy) }} />} leading={<CollectionMark />} href={storeHref(store)} />;
      })}
      {admin ? <AddRow /> : null}
    </Group>
  );
}

export interface CollectionActivity {
  agents: readonly AgentMemoryUsage[];
  dim: boolean;
}

interface RowProps {
  store: MemoryStore;
  servers: readonly Server[] | undefined;
  activity: CollectionActivity | null;
}

function CollectionRow({ store, servers, activity }: RowProps): ReactNode {
  const lines = storeLines(store, ownerName(store, servers));
  const usage = store.ownAgent === null ? undefined : activity?.agents.find((agent) => agent.id === store.ownAgent);
  const leading = store.ownAgent === null ? <CollectionMark /> : <AgentPicture agent={store.ownAgent} servers={servers} />;
  return <Item title={store.name} subtitle={lines.subtitle} detail={lines.detail} value={usage === undefined ? undefined : agentActivityWords(usage)} leading={leading} href={storeHref(store)} />;
}

const orgNote = (admin: boolean): string | undefined => (admin ? undefined : COLLECTIONS_MEMBER_NOTE);

function NoCollections({ onNew }: { onNew: () => void }): ReactNode {
  if (!isAdmin()) return <NotShared icon="users" />;
  return <StateBlock icon="users" title="No collections yet" text={COLLECTIONS_EMPTY} action={{ label: 'New collection', primary: true, onPress: onNew }} />;
}

interface RowShape {
  key: string;
  own: boolean;
  detail: boolean;
}

function guessedShapes(servers: readonly Server[] | undefined, admin: boolean): RowShape[] {
  const own = admin && servers !== undefined ? servers.length : OWN_ROWS_GUESS;
  return [...Array.from({ length: own }, (_, at) => ({ key: `own:${String(at)}`, own: true, detail: true })), { key: 'shared', own: false, detail: true }];
}

function KnownRowPending({ store, servers, values, at }: { store: MemoryStore; servers: readonly Server[] | undefined; values: boolean; at: number }): ReactNode {
  const lines = storeLines(store, ownerName(store, servers));
  const own = store.ownAgent !== null;
  const leading = store.ownAgent === null ? <CollectionMark /> : <AgentPicture agent={store.ownAgent} servers={servers} />;
  const width = (OWN_ROWS_PENDING[at % OWN_ROWS_PENDING.length] ?? OWN_ROWS_PENDING[0]).value;
  const value = values && own ? <SkeletonText size="md" width={width} /> : undefined;
  return <Item title={store.name} subtitle={lines.subtitle} detail={lines.detail} trailing={value} leading={leading} href={storeHref(store)} chevron />;
}

function RowSkeleton({ shape, at, values }: { shape: RowShape; at: number; values: boolean }): ReactNode {
  if (shape.own) {
    const own = OWN_ROWS_PENDING[at % OWN_ROWS_PENDING.length] ?? OWN_ROWS_PENDING[0];
    return <ItemSkeleton title={own.title} subtitle={own.subtitle} detail={own.detail} value={values ? own.value : undefined} leading={<AgentFaceSkeleton />} chevron />;
  }
  const shared = SHARED_ROWS_PENDING[at % SHARED_ROWS_PENDING.length] ?? SHARED_ROWS_PENDING[0];
  return <ItemSkeleton title={shared.title} subtitle={shared.subtitle} detail={shape.detail ? shared.detail : undefined} leading={<MarkSkeleton />} chevron />;
}

interface OrgCollectionsSkeletonProps {
  stores: readonly MemoryStore[] | null | undefined;
  servers: readonly Server[] | undefined;
  values: boolean;
  onNew: () => void;
}

export function OrgCollectionsSkeleton({ stores, servers, values, onNew }: OrgCollectionsSkeletonProps): ReactNode {
  if (stores === null) return null;
  if (stores?.length === 0) return <NoCollections onNew={onNew} />;
  const admin = isAdmin();
  const rows =
    stores === undefined
      ? guessedShapes(servers, admin).map((shape, at) => <RowSkeleton key={shape.key} shape={shape} at={at} values={values} />)
      : [...stores].sort(byName).map((store, at) => <KnownRowPending key={store.id} store={store} servers={servers} values={values} at={at} />);
  return (
    <Group label={LABEL} note={orgNote(admin)}>
      <Skeleton>{rows}</Skeleton>
    </Group>
  );
}

interface OrgCollectionsProps {
  query: UseQueryResult<MemoryStore[] | null>;
  onNew: () => void;
  servers: readonly Server[] | undefined;
  activity: CollectionActivity | null;
}

export function OrgCollections({ query, onNew, servers, activity }: OrgCollectionsProps): ReactNode {
  if (query.data === null) return null;
  if (query.data === undefined) return query.error === null ? null : <Failed query={query} />;
  if (query.data.length === 0) return <NoCollections onNew={onNew} />;
  return (
    <Dimmed dim={activity?.dim ?? false}>
      <Group label={LABEL} note={orgNote(isAdmin())}>
        {[...query.data].sort(byName).map((store) => <CollectionRow key={store.id} store={store} servers={servers} activity={activity} />)}
      </Group>
    </Dimmed>
  );
}
