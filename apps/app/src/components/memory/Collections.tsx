import { type ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { storesOf, type MemoryStore } from '@metro-labs/client/api/memory-stores';
import type { AgentMemoryUsage } from '@metro-labs/client/api/memory-usage';
import type { Server } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { routeHash } from '@metro-labs/client/route';
import { Icon } from '../Icon.js';
import { SummaryLine } from '../connectors/AgentFace.js';
import { FileMark } from '../skills/SkillMark.js';
import { Dimmed } from '../skills/UsageParts.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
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

function agentNote(given: readonly MemoryStore[], admin: boolean): string | undefined {
  if (!admin) return given.length === 0 ? NOT_SHARED_NOTE : AGENT_MEMBER_NOTE;
  return given.length === 0 ? AGENT_NONE : undefined;
}

export function AgentCollections({ agent, hideEmpty = false }: { agent: string; hideEmpty?: boolean }): ReactNode {
  const stores = useMemoryStoresQuery();
  if (stores.data === null) return null;
  if (stores.data === undefined && stores.error !== null) return <Failed query={stores} />;
  if (stores.data === undefined)
    return (
      <Group label={LABEL}>
        <RowsSkeleton rows={2} trailing={false} />
      </Group>
    );
  const admin = isAdmin();
  const given = storesOf(stores.data, agent).sort(byName);
  if (hideEmpty && given.length === 0) return null;
  return (
    <Group label={LABEL} note={agentNote(given, admin)}>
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

interface OrgCollectionsProps {
  query: UseQueryResult<MemoryStore[] | null>;
  onNew: () => void;
  servers: readonly Server[] | undefined;
  activity: CollectionActivity | null;
}

export function OrgCollections({ query, onNew, servers, activity }: OrgCollectionsProps): ReactNode {
  if (query.data === null) return null;
  if (query.data === undefined) return query.error === null ? null : <Failed query={query} />;
  if (query.data.length === 0 && !isAdmin()) return <NotShared icon="users" />;
  const admin = isAdmin();
  if (query.data.length === 0) return <StateBlock icon="users" title="No collections yet" text={COLLECTIONS_EMPTY} action={{ label: 'New collection', primary: true, onPress: onNew }} />;
  return (
    <Dimmed dim={activity?.dim ?? false}>
      <Group label={LABEL} note={admin ? undefined : COLLECTIONS_MEMBER_NOTE}>
        {[...query.data].sort(byName).map((store) => <CollectionRow key={store.id} store={store} servers={servers} activity={activity} />)}
      </Group>
    </Dimmed>
  );
}
