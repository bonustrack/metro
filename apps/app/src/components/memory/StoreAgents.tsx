import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@stage-labs/kit/react-native/button';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { giveMemoryStore, takeMemoryStore, type MemoryStore, type StoreAgent } from '@metro-labs/client/api/memory-stores';
import type { ToolPolicy } from '@metro-labs/client/api/policy';
import { serverLabel, type Server } from '@metro-labs/client/api/servers';
import { AgentAvatar } from '../AgentAvatar.js';
import { DeleteMenu } from '../DeleteMenu.js';
import { AgentFace } from '../connectors/AgentFace.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Group, Groups } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { PermissionControl } from '../ui/PermissionControl.js';
import { AVATAR_SIZE } from '../ui/sizes.js';
import { refreshMemory } from '../../lib/memory-queries.js';
import { FULL_LINE, giveChoices, removeLines, STORE_GROUPS, storeAgentName, storeChoice, withStoreChoice, type GiveChoice } from '../../lib/memory-stores.js';
import { GROUP_WORD, type PermissionChoice, type PermissionGroup } from '../../lib/permission-words.js';
import { queryError, useServersQuery } from '../../lib/queries.js';

const ROW_GAP = 14;
export const OWN_LINE = 'Own memory';
const ADMIN_NOTE = 'An agent reads and writes it by default. Ask makes it wait for an approval on metro.box, Block refuses.';
const MEMBER_NOTE = 'Only an admin of the organization changes who has it and what they may do.';

const styles = StyleSheet.create({ row: { gap: 12, paddingVertical: 14, borderBottomWidth: 1 } });

type Servers = readonly Server[] | undefined;

interface Pending {
  agent: string;
  policy: ToolPolicy;
}

interface Access {
  pending: Pending | null;
  error: string | null;
  pick: (row: StoreAgent, name: string, group: PermissionGroup, choice: PermissionChoice) => void;
}

function useAccess(store: MemoryStore): Access {
  const client = useQueryClient();
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pick = (row: StoreAgent, name: string, group: PermissionGroup, choice: PermissionChoice): void => {
    if (pending !== null) return;
    const policy = withStoreChoice(row.policy, group, choice);
    setPending({ agent: row.agent, policy });
    setError(null);
    giveMemoryStore(store.id, row.agent, policy)
      .then(() => refreshMemory(client))
      .catch((err: unknown) => { setError(queryError(err, `Could not change what ${name} may do.`)); })
      .finally(() => { setPending(null); });
  };
  return { pending, error, pick };
}

interface Give {
  busy: string | null;
  error: string | null;
  add: (server: Server) => void;
}

function useGive(store: MemoryStore): Give {
  const client = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const add = (server: Server): void => {
    if (busy !== null) return;
    setBusy(server.id);
    setError(null);
    giveMemoryStore(store.id, server.id)
      .then(() => refreshMemory(client))
      .catch((err: unknown) => { setError(queryError(err, `Could not add it to ${serverLabel(server)}.`)); })
      .finally(() => { setBusy(null); });
  };
  return { busy, error, add };
}

export function HolderFace({ row, servers }: { row: Pick<StoreAgent, 'agent'>; servers: Servers }): ReactNode {
  const server = servers?.find((one) => one.id === row.agent);
  return server === undefined ? <AgentAvatar seed={row.agent} size={AVATAR_SIZE.row} /> : <AgentFace server={server} dot={null} />;
}

export function HolderName({ name }: { name: string }): ReactNode {
  return (
    <Text size="md" numberOfLines={1}>
      {name}
    </Text>
  );
}

function Remove({ store, row, name }: { store: MemoryStore; row: StoreAgent; name: string }): ReactNode {
  const client = useQueryClient();
  return (
    <DeleteMenu
      ghost
      label={`Actions for ${name}`}
      item={`Remove from ${name}`}
      action="Remove"
      title={`Remove “${store.name}” from ${name}?`}
      name={name}
      lines={removeLines(name, store.name)}
      failure={`Could not remove it from ${name}.`}
      run={async () => {
        await takeMemoryStore(store.id, row.agent);
        await refreshMemory(client);
      }}
    />
  );
}

export function OwnRow({ row, servers }: { row: Pick<StoreAgent, 'agent' | 'name'>; servers: Servers }): ReactNode {
  return <Item title={storeAgentName(row, servers)} subtitle={OWN_LINE} leading={<HolderFace row={row} servers={servers} />} chevron={false} />;
}

interface AccessFrameProps {
  face: ReactNode;
  name: ReactNode;
  menu: ReactNode;
  children: ReactNode;
}

export function AccessFrame({ face, name, menu, children }: AccessFrameProps): ReactNode {
  const palette = useKitPalette();
  const frame = StyleSheet.flatten([styles.row, { borderBottomColor: palette.border }]);
  return (
    <View style={frame}>
      <Row align="center" gap={ROW_GAP}>
        {face}
        <Column weight={1} minWidth={0}>
          {name}
        </Column>
        {menu}
      </Row>
      <Row align="center" gap={20} wrap padding={{ left: AVATAR_SIZE.row + ROW_GAP }}>
        {children}
      </Row>
    </View>
  );
}

export function GroupChoice({ group, children }: { group: PermissionGroup; children: ReactNode }): ReactNode {
  return (
    <Row align="center" gap={8}>
      <Text size="xs" color="secondary">{GROUP_WORD[group]}</Text>
      {children}
    </Row>
  );
}

interface AccessRowProps {
  store: MemoryStore;
  row: StoreAgent;
  servers: Servers;
  admin: boolean;
  access: Access;
}

function AccessRow({ store, row, servers, admin, access }: AccessRowProps): ReactNode {
  const name = storeAgentName(row, servers);
  const saving = access.pending?.agent === row.agent;
  const policy = saving && access.pending !== null ? access.pending.policy : row.policy;
  return (
    <AccessFrame face={<HolderFace row={row} servers={servers} />} name={<HolderName name={name} />} menu={admin ? <Remove store={store} row={row} name={name} /> : null}>
      {STORE_GROUPS.map((group) => (
        <GroupChoice key={group} group={group}>
          <PermissionControl label={`${GROUP_WORD[group]} for ${name}`} value={storeChoice(policy, group)} size="sm" disabled={!admin || access.pending !== null}
            onChange={admin ? (choice) => { access.pick(row, name, group, choice); } : undefined} />
        </GroupChoice>
      ))}
    </AccessFrame>
  );
}

const heldLabel = (store: MemoryStore): string => {
  const count = store.agents.length;
  return count === 0 ? `No agent has ${store.name}` : `${String(count)} ${count === 1 ? 'agent has' : 'agents have'} ${store.name}`;
};

export const heldNote = (admin: boolean): string => (admin ? ADMIN_NOTE : MEMBER_NOTE);

export const holders = (store: MemoryStore, servers: Servers): StoreAgent[] =>
  [...store.agents].sort((a, b) => Number(b.own) - Number(a.own) || storeAgentName(a, servers).localeCompare(storeAgentName(b, servers)));

export function HeldFrame({ store, admin, error, children }: { store: MemoryStore; admin: boolean; error?: string | null; children: ReactNode }): ReactNode {
  return (
    <Group label={heldLabel(store)} note={heldNote(admin)} error={error} wide>
      {children}
    </Group>
  );
}

function HeldRows({ store, servers, admin }: { store: MemoryStore; servers: Servers; admin: boolean }): ReactNode {
  const access = useAccess(store);
  return (
    <HeldFrame store={store} admin={admin} error={access.error}>
      {holders(store, servers).map((row) => (row.own ? <OwnRow key={row.agent} row={row} servers={servers} /> : <AccessRow key={row.agent} store={store} row={row} servers={servers} admin={admin} access={access} />))}
    </HeldFrame>
  );
}

export function OtherFrame({ store, error, children }: { store: MemoryStore; error?: string | null; children: ReactNode }): ReactNode {
  return (
    <Group label={`Without ${store.name}`} error={error} wide>
      {children}
    </Group>
  );
}

export function ChoiceRow({ choice, trailing }: { choice: GiveChoice; trailing: ReactNode }): ReactNode {
  return <Item title={serverLabel(choice.server)} subtitle={choice.full ? FULL_LINE : undefined} leading={<AgentFace server={choice.server} dot={null} />} chevron={false} trailing={trailing} />;
}

export function AddButton({ loading = false, disabled, onPress }: { loading?: boolean; disabled: boolean; onPress?: () => void }): ReactNode {
  return <Button color="secondary" label="Add" loading={loading} disabled={disabled} onPress={onPress} />;
}

function OtherRows({ store, stores, servers, admin }: { store: MemoryStore; stores: readonly MemoryStore[]; servers: readonly Server[]; admin: boolean }): ReactNode {
  const give = useGive(store);
  const choices = giveChoices(store, stores, servers);
  if (choices.length === 0) return null;
  return (
    <OtherFrame store={store} error={give.error}>
      {choices.map((choice) => (
        <ChoiceRow key={choice.server.id} choice={choice}
          trailing={admin ? <AddButton loading={give.busy === choice.server.id} disabled={choice.full || give.busy !== null} onPress={() => { give.add(choice.server); }} /> : undefined} />
      ))}
    </OtherFrame>
  );
}

interface StoreAgentsProps {
  store: MemoryStore;
  stores: readonly MemoryStore[];
  admin: boolean;
}

export function StoreAgents({ store, stores, admin }: StoreAgentsProps): ReactNode {
  const servers = useServersQuery();
  const others =
    servers.data === undefined ? (
      servers.error === null ? null : <ErrorState title="Could not load the agents" text={queryError(servers.error, 'Metro did not answer.')} onRetry={servers.refetch} />
    ) : (
      <OtherRows store={store} stores={stores} servers={servers.data} admin={admin} />
    );
  return (
    <Groups>
      <HeldRows store={store} servers={servers.data} admin={admin} />
      {others}
    </Groups>
  );
}
