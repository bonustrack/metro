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
import { FULL_LINE, giveChoices, removeLines, STORE_GROUPS, storeAgentName, storeChoice, withStoreChoice } from '../../lib/memory-stores.js';
import { GROUP_WORD, type PermissionChoice, type PermissionGroup } from '../../lib/permission-words.js';
import { queryError, useServersQuery } from '../../lib/queries.js';

const ROW_GAP = 14;
const OWN_LINE = 'Own memory';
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

function Face({ row, servers }: { row: StoreAgent; servers: Servers }): ReactNode {
  const server = servers?.find((one) => one.id === row.agent);
  return server === undefined ? <AgentAvatar seed={row.agent} size={AVATAR_SIZE.row} /> : <AgentFace server={server} dot={null} />;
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

function OwnRow({ row, servers }: { row: StoreAgent; servers: Servers }): ReactNode {
  return <Item title={storeAgentName(row, servers)} subtitle={OWN_LINE} leading={<Face row={row} servers={servers} />} chevron={false} />;
}

interface AccessRowProps {
  store: MemoryStore;
  row: StoreAgent;
  servers: Servers;
  admin: boolean;
  access: Access;
}

function AccessRow({ store, row, servers, admin, access }: AccessRowProps): ReactNode {
  const palette = useKitPalette();
  const name = storeAgentName(row, servers);
  const saving = access.pending?.agent === row.agent;
  const policy = saving && access.pending !== null ? access.pending.policy : row.policy;
  const frame = StyleSheet.flatten([styles.row, { borderBottomColor: palette.border }]);
  return (
    <View style={frame}>
      <Row align="center" gap={ROW_GAP}>
        <Face row={row} servers={servers} />
        <Column weight={1} minWidth={0}>
          <Text size="md" numberOfLines={1}>{name}</Text>
        </Column>
        {admin ? <Remove store={store} row={row} name={name} /> : null}
      </Row>
      <Row align="center" gap={20} wrap padding={{ left: AVATAR_SIZE.row + ROW_GAP }}>
        {STORE_GROUPS.map((group) => (
          <Row key={group} align="center" gap={8}>
            <Text size="xs" color="secondary">{GROUP_WORD[group]}</Text>
            <PermissionControl label={`${GROUP_WORD[group]} for ${name}`} value={storeChoice(policy, group)} size="sm" disabled={!admin || access.pending !== null}
              onChange={admin ? (choice) => { access.pick(row, name, group, choice); } : undefined} />
          </Row>
        ))}
      </Row>
    </View>
  );
}

const heldLabel = (store: MemoryStore): string => {
  const count = store.agents.length;
  return count === 0 ? `No agent has ${store.name}` : `${String(count)} ${count === 1 ? 'agent has' : 'agents have'} ${store.name}`;
};

function HeldRows({ store, servers, admin }: { store: MemoryStore; servers: Servers; admin: boolean }): ReactNode {
  const access = useAccess(store);
  const rows = [...store.agents].sort((a, b) => Number(b.own) - Number(a.own) || storeAgentName(a, servers).localeCompare(storeAgentName(b, servers)));
  return (
    <Group label={heldLabel(store)} note={admin ? ADMIN_NOTE : MEMBER_NOTE} error={access.error} wide>
      {rows.map((row) => (row.own ? <OwnRow key={row.agent} row={row} servers={servers} /> : <AccessRow key={row.agent} store={store} row={row} servers={servers} admin={admin} access={access} />))}
    </Group>
  );
}

function OtherRows({ store, stores, servers, admin }: { store: MemoryStore; stores: readonly MemoryStore[]; servers: readonly Server[]; admin: boolean }): ReactNode {
  const give = useGive(store);
  const choices = giveChoices(store, stores, servers);
  if (choices.length === 0) return null;
  return (
    <Group label={`Without ${store.name}`} error={give.error} wide>
      {choices.map(({ server, full }) => (
        <Item key={server.id} title={serverLabel(server)} subtitle={full ? FULL_LINE : undefined} leading={<AgentFace server={server} dot={null} />} chevron={false}
          trailing={admin ? <Button color="secondary" label="Add" loading={give.busy === server.id} disabled={full || give.busy !== null} onPress={() => { give.add(server); }} /> : undefined} />
      ))}
    </Group>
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
