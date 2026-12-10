import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { getDefaultButtonRadius } from '@stage-labs/kit/react-native/button';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { STORES_PER_AGENT, storesOf, type MemoryStore, type StoreAgent } from '@metro-labs/client/api/memory-stores';
import type { Server } from '@metro-labs/client/api/servers';
import { AgentFaceSkeleton } from '../connectors/AgentFace.js';
import { MenuSkeleton } from '../skills/SkillMark.js';
import { GroupSkeleton, Groups } from '../ui/Group.js';
import { ItemSkeleton } from '../ui/Item.js';
import { PermissionControlSkeleton } from '../ui/PermissionControl.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { AccessFrame, AddButton, ChoiceRow, GroupChoice, HeldFrame, heldNote, HolderFace, HolderName, holders, OtherFrame, OWN_LINE, OwnRow } from './StoreAgents.js';
import { FULL_LINE, giveChoices, STORE_GROUPS, storeAgentName } from '../../lib/memory-stores.js';
import { shapeColor } from '../../lib/theme.js';

type Servers = readonly Server[] | undefined;

const LABEL_PENDING = 176;
const OWN_PENDING = 56;
const OWN_LINE_PENDING = 72;
const NAMES_PENDING = [72, 56, 88] as const;
const SHARED_GUESS = 2;
const LOADING = 'Loading';

interface OwnerGuess {
  agent: string;
  name: string;
  full: boolean;
}

const styles = StyleSheet.create({ add: { alignSelf: 'flex-start' }, hidden: { opacity: 0, pointerEvents: 'none' } });

function AddSkeleton(): ReactNode {
  const pill = StyleSheet.flatten([styles.add, { borderRadius: getDefaultButtonRadius(), backgroundColor: shapeColor(useKitPalette()) }]);
  return (
    <View style={pill} accessibilityLabel={LOADING}>
      <View style={styles.hidden} aria-hidden>
        <AddButton disabled />
      </View>
    </View>
  );
}

function holderParts(row: StoreAgent | null, servers: Servers, at: number): { face: ReactNode; name: ReactNode } {
  if (row === null || servers === undefined) return { face: <AgentFaceSkeleton />, name: <SkeletonText size="md" width={NAMES_PENDING[at % NAMES_PENDING.length] ?? NAMES_PENDING[0]} /> };
  return { face: <HolderFace row={row} servers={servers} />, name: <HolderName name={storeAgentName(row, servers)} /> };
}

function AccessSkeleton({ row, servers, admin, at }: { row: StoreAgent | null; servers: Servers; admin: boolean; at: number }): ReactNode {
  const parts = holderParts(row, servers, at);
  return (
    <AccessFrame face={parts.face} name={parts.name} menu={admin ? <MenuSkeleton /> : null}>
      {STORE_GROUPS.map((group) => (
        <GroupChoice key={group} group={group}>
          <PermissionControlSkeleton size="sm" />
        </GroupChoice>
      ))}
    </AccessFrame>
  );
}

function OwnSkeleton({ row, servers }: { row: Pick<StoreAgent, 'agent' | 'name'>; servers: Servers }): ReactNode {
  if (servers !== undefined) return <OwnRow row={row} servers={servers} />;
  return <ItemSkeleton title={OWN_PENDING} subtitleText={OWN_LINE} leading={<AgentFaceSkeleton />} />;
}

function KnownHeld({ store, servers, admin }: { store: MemoryStore; servers: Servers; admin: boolean }): ReactNode {
  const rows = holders(store, servers);
  return (
    <HeldFrame store={store} admin={admin}>
      {rows.length === 0 ? null : (
        <Skeleton>
          {rows.map((row, at) => (row.own ? <OwnSkeleton key={row.agent} row={row} servers={servers} /> : <AccessSkeleton key={row.agent} row={row} servers={servers} admin={admin} at={at} />))}
        </Skeleton>
      )}
    </HeldFrame>
  );
}

function guessedRows(id: string, servers: Servers, admin: boolean): ReactNode {
  if (servers === undefined) return <ItemSkeleton title={OWN_PENDING} subtitle={OWN_LINE_PENDING} leading={<AgentFaceSkeleton />} />;
  if (servers.some((server) => server.id === id)) return <OwnRow row={{ agent: id, name: null }} servers={servers} />;
  return Array.from({ length: SHARED_GUESS }, (_, at) => <AccessSkeleton key={at} row={null} servers={servers} admin={admin} at={at} />);
}

function GuessedHeld({ id, servers, admin }: { id: string; servers: Servers; admin: boolean }): ReactNode {
  return (
    <GroupSkeleton label={LABEL_PENDING} note={heldNote(admin)} wide>
      <Skeleton>{guessedRows(id, servers, admin)}</Skeleton>
    </GroupSkeleton>
  );
}

function OthersSkeleton({ store, stores, servers, admin }: { store: MemoryStore; stores: readonly MemoryStore[]; servers: readonly Server[]; admin: boolean }): ReactNode {
  const choices = giveChoices(store, stores, servers);
  if (choices.length === 0) return null;
  return (
    <OtherFrame store={store}>
      <Skeleton>
        {choices.map((choice) => (
          <ChoiceRow key={choice.server.id} choice={choice} trailing={admin ? <AddSkeleton /> : undefined} />
        ))}
      </Skeleton>
    </OtherFrame>
  );
}

const ownerOf = (stores: readonly MemoryStore[], own: MemoryStore, agent: string): OwnerGuess => ({
  agent,
  name: own.agents.find((row) => row.agent === agent)?.name ?? '',
  full: storesOf(stores, agent).length >= STORES_PER_AGENT,
});

function ownersWithout(store: MemoryStore, stores: readonly MemoryStore[]): OwnerGuess[] {
  const holds = new Set(store.agents.map((row) => row.agent));
  return stores.flatMap((own) => (own.ownAgent === null || holds.has(own.ownAgent) ? [] : [ownerOf(stores, own, own.ownAgent)])).sort((a, b) => a.name.localeCompare(b.name));
}

function OwnersSkeleton({ store, stores }: { store: MemoryStore; stores: readonly MemoryStore[] }): ReactNode {
  const owners = ownersWithout(store, stores);
  if (owners.length === 0) return null;
  return (
    <OtherFrame store={store}>
      <Skeleton>
        {owners.map((owner, at) => (
          <ItemSkeleton key={owner.agent} title={NAMES_PENDING[at % NAMES_PENDING.length] ?? NAMES_PENDING[0]} subtitleText={owner.full ? FULL_LINE : undefined} leading={<AgentFaceSkeleton />} trailing={<AddSkeleton />} />
        ))}
      </Skeleton>
    </OtherFrame>
  );
}

interface StoreAgentsSkeletonProps {
  id: string;
  store: MemoryStore | null;
  stores: readonly MemoryStore[] | undefined;
  servers: Servers;
  admin: boolean;
}

function Others({ store, stores, servers, admin }: Omit<StoreAgentsSkeletonProps, 'id'>): ReactNode {
  if (store === null || stores === undefined) return null;
  if (servers !== undefined) return <OthersSkeleton store={store} stores={stores} servers={servers} admin={admin} />;
  return admin ? <OwnersSkeleton store={store} stores={stores} /> : null;
}

export function StoreAgentsSkeleton({ id, store, stores, servers, admin }: StoreAgentsSkeletonProps): ReactNode {
  return (
    <Groups>
      {store === null ? <GuessedHeld id={id} servers={servers} admin={admin} /> : <KnownHeld store={store} servers={servers} admin={admin} />}
      <Others store={store} stores={stores} servers={servers} admin={admin} />
    </Groups>
  );
}
