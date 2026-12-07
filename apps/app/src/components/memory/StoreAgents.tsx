import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { giveMemoryStore, takeMemoryStore, type MemoryStore, type StoreAgent } from '@metro-labs/client/api/memory-stores';
import type { ToolPolicy } from '@metro-labs/client/api/policy';
import { serverLabel, type Server } from '@metro-labs/client/api/servers';
import { AgentAvatar } from '../AgentAvatar.js';
import { DeleteMenu } from '../DeleteMenu.js';
import { Icon } from '../Icon.js';
import { Modal } from '../Modal.js';
import { AgentFace } from '../connectors/AgentFace.js';
import { Group, Rows } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { PermissionControl } from '../ui/PermissionControl.js';
import { AVATAR_SIZE, ICON_SIZE } from '../ui/sizes.js';
import { refreshMemory } from '../../lib/memory-queries.js';
import { FULL_LINE, giveChoices, removeLines, STORE_GROUPS, storeAgentName, storeChoice, withStoreChoice, type GiveChoice } from '../../lib/memory-stores.js';
import { GROUP_WORD, type PermissionChoice, type PermissionGroup } from '../../lib/permission-words.js';
import { queryError } from '../../lib/queries.js';

const LABEL = 'Given to';
const ROW_GAP = 14;
const ADMIN_NOTE = 'An agent reads and writes it by default. Ask makes it wait for an approval on metro.box, Block refuses.';
const MEMBER_NOTE = 'Only an admin of the organization changes who has it and what they may do.';
const NONE = 'No agent has it yet.';

const styles = StyleSheet.create({ row: { gap: 12, paddingVertical: 14, borderBottomWidth: 1 } });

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

function Face({ row, server }: { row: StoreAgent; server: Server | undefined }): ReactNode {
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

interface AccessRowProps {
  store: MemoryStore;
  row: StoreAgent;
  servers: readonly Server[] | undefined;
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
        <Face row={row} server={servers?.find((one) => one.id === row.agent)} />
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

function Choices({ choices, busy, give }: { choices: GiveChoice[] | null; busy: string | null; give: (server: Server) => void }): ReactNode {
  if (choices === null) return <Text size="md" color="danger">Metro could not load the agents of the organization. Close this and try again.</Text>;
  if (choices.length === 0) return <Text size="md" color="secondary">Every agent has it already.</Text>;
  return (
    <Rows>
      {choices.map(({ server, full }) => (
        <Item key={server.id} title={serverLabel(server)} subtitle={busy === server.id ? 'Giving…' : full ? FULL_LINE : undefined} leading={<AgentFace server={server} dot={null} />} chevron={false}
          onPress={full || busy !== null ? undefined : () => { give(server); }} />
      ))}
    </Rows>
  );
}

function GiveModal({ store, choices, onClose }: { store: MemoryStore; choices: GiveChoice[] | null; onClose: () => void }): ReactNode {
  const client = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const give = (server: Server): void => {
    if (busy !== null) return;
    setBusy(server.id);
    setError(null);
    giveMemoryStore(store.id, server.id)
      .then(() => refreshMemory(client))
      .then(onClose)
      .catch((err: unknown) => { setError(queryError(err, `Could not give it to ${serverLabel(server)}.`)); })
      .finally(() => { setBusy(null); });
  };
  return (
    <Modal title="Give to an agent" open onClose={() => { if (busy === null) onClose(); }}>
      <Column gap={16}>
        <Text size="md" color="secondary">{`The agent can read and write “${store.name}” at once. You can make it stricter after.`}</Text>
        <Choices choices={choices} busy={busy} give={give} />
        {error === null ? null : <Text size="md" color="danger">{error}</Text>}
      </Column>
    </Modal>
  );
}

function GiveRow({ onPress }: { onPress: () => void }): ReactNode {
  const palette = useKitPalette();
  return <Item title="Give to an agent" leading={<Icon name="plus" size={ICON_SIZE.md} color={palette.link} />} chevron={false} onPress={onPress} />;
}

interface StoreAgentsProps {
  store: MemoryStore;
  stores: readonly MemoryStore[];
  servers: readonly Server[] | undefined;
  admin: boolean;
}

export function StoreAgents({ store, stores, servers, admin }: StoreAgentsProps): ReactNode {
  const access = useAccess(store);
  const [giving, setGiving] = useState(false);
  const rows = [...store.agents].sort((a, b) => storeAgentName(a, servers).localeCompare(storeAgentName(b, servers)));
  const note = [rows.length === 0 ? NONE : null, admin ? ADMIN_NOTE : MEMBER_NOTE].filter((part) => part !== null).join(' ');
  return (
    <>
      <Group label={LABEL} note={note} error={access.error}>
        {rows.map((row) => <AccessRow key={row.agent} store={store} row={row} servers={servers} admin={admin} access={access} />)}
        {admin ? <GiveRow onPress={() => { setGiving(true); }} /> : null}
      </Group>
      {giving ? <GiveModal store={store} choices={servers === undefined ? null : giveChoices(store, stores, servers)} onClose={() => { setGiving(false); }} /> : null}
    </>
  );
}
