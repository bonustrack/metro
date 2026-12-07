import { type ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { storesOf, type MemoryStore } from '@metro-labs/client/api/memory-stores';
import { activeAccount } from '@metro-labs/client/auth/account';
import { routeHash } from '@metro-labs/client/route';
import { Icon } from '../Icon.js';
import { SummaryLine } from '../connectors/AgentFace.js';
import { FileMark } from '../skills/SkillMark.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { RowsSkeleton } from '../ui/RowsSkeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { storeTarget } from '../../lib/memory-place.js';
import { useMemoryStoresQuery } from '../../lib/memory-queries.js';
import { accessParts, SHARED_EMPTY, SHARED_MEMBER_NOTE, storeLines } from '../../lib/memory-stores.js';
import { queryError } from '../../lib/queries.js';

const LABEL = 'Shared memory';
const AGENT_NONE = 'This agent has no shared memory yet.';
const AGENT_MEMBER_NOTE = 'Only an admin of the organization gives shared memory to agents.';

const isAdmin = (): boolean => activeAccount()?.role === 'admin';

const storeHref = (store: Pick<MemoryStore, 'id'>): string => routeHash(storeTarget(store.id, ''));

const byName = (a: MemoryStore, b: MemoryStore): number => a.name.localeCompare(b.name);

export function StoreMark(): ReactNode {
  return <FileMark icon="users" />;
}

function Failed({ query }: { query: UseQueryResult<MemoryStore[] | null> }): ReactNode {
  return <ErrorState title="Could not load the shared memory" text={queryError(query.error, 'Metro did not answer.')} onRetry={query.refetch} />;
}

function GiveRow(): ReactNode {
  const palette = useKitPalette();
  return <Item title="Give shared memory" subtitle="Choose it in the organization's Memory section" leading={<Icon name="plus" size={ICON_SIZE.md} color={palette.link} />} href={routeHash({ kind: 'org-memory' })} />;
}

const agentNote = (given: readonly MemoryStore[], admin: boolean): string | undefined =>
  [given.length === 0 ? AGENT_NONE : null, admin ? null : AGENT_MEMBER_NOTE].filter((part) => part !== null).join(' ') || undefined;

export function AgentStores({ agent }: { agent: string }): ReactNode {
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
  return (
    <Group label={LABEL} note={agentNote(given, admin)}>
      {given.map((store) => {
        const policy = store.agents.find((row) => row.agent === agent)?.policy ?? {};
        return <Item key={store.id} title={store.name} subtitle={<SummaryLine summary={{ kind: 'groups', parts: accessParts(policy) }} />} leading={<StoreMark />} href={storeHref(store)} />;
      })}
      {admin ? <GiveRow /> : null}
    </Group>
  );
}

export function OrgStores({ query, onNew }: { query: UseQueryResult<MemoryStore[] | null>; onNew: () => void }): ReactNode {
  if (query.data === null) return null;
  if (query.data === undefined) return query.error === null ? null : <Failed query={query} />;
  const admin = isAdmin();
  if (query.data.length === 0) return <StateBlock icon="users" title="No shared memory yet" text={SHARED_EMPTY} action={admin ? { label: 'New shared memory', primary: true, onPress: onNew } : undefined} />;
  return (
    <Group label={LABEL} note={admin ? undefined : SHARED_MEMBER_NOTE}>
      {[...query.data].sort(byName).map((store) => {
        const lines = storeLines(store);
        return <Item key={store.id} title={store.name} subtitle={lines.subtitle} detail={lines.detail} leading={<StoreMark />} href={storeHref(store)} />;
      })}
    </Group>
  );
}
