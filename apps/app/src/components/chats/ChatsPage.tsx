import { type ReactNode } from 'react';
import { Button } from '@stage-labs/kit/react-native/button';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { flattenAccounts, type FlatAccount } from '@metro-labs/client/api/accounts';
import { Icon } from '../Icon.js';
import { Group, Groups } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Skeleton } from '../ui/Skeleton.js';
import { StateBlock } from '../ui/StateBlock.js';
import { ChannelRow, ChannelRowSkeleton } from './ChannelRow.js';
import { RecentConversations } from './RecentConversations.js';
import { useReceive } from './use-receive.js';
import { VoiceRow, VoiceRowSkeleton } from './VoiceRow.js';
import { go } from '../../lib/nav.js';
import { queryError, useStationsQuery } from '../../lib/queries.js';
import { useDocumentTitle } from '../../lib/title.js';
import { ICON_SIZE } from '../ui/sizes.js';

const LABEL = 'Channels';
const RECEIVE_NOTE = 'Off stops new messages. Tools keep working.';
const PLUS = ICON_SIZE.sm;
const CHANNELS_PENDING = [
  { title: 122, subtitle: 154 },
  { title: 96, subtitle: 114 },
  { title: 138, subtitle: 87 },
] as const;

function AddChat({ onPress }: { onPress: () => void }): ReactNode {
  const palette = useKitPalette();
  return <Button size="sm" color="secondary" label="Add channel" icon={<Icon name="plus" size={PLUS} color={palette.link} />} onPress={onPress} />;
}

interface ChannelsGroupProps {
  onAdd: () => void;
  note?: string;
  error?: string | null;
  children: ReactNode;
}

function ChannelsGroup({ onAdd, note, error, children }: ChannelsGroupProps): ReactNode {
  return (
    <Group label={LABEL} action={<AddChat onPress={onAdd} />} note={note} error={error}>
      {children}
    </Group>
  );
}

interface ChannelsProps {
  project: string;
  agentId: string;
  accounts: FlatAccount[];
  onAdd: () => void;
}

function Channels({ project, agentId, accounts, onAdd }: ChannelsProps): ReactNode {
  const receive = useReceive(agentId);
  if (accounts.length === 0)
    return (
      <ChannelsGroup onAdd={onAdd}>
        <Item title="No chat yet" subtitle="Add one, so people can write to the agent." onPress={onAdd} chevron={false} />
      </ChannelsGroup>
    );
  return (
    <ChannelsGroup onAdd={onAdd} note={RECEIVE_NOTE} error={receive.error}>
      {accounts.map((item) => {
        const id = item.row.id ?? '';
        return (
          <ChannelRow
            key={`${item.station}/${id}`}
            item={item}
            project={project}
            receiving={receive.receiving(item.station, id, item.row.enabled)}
            busy={receive.busy(item.station, id)}
            onToggle={(next) => {
              receive.toggle(item.station, id, next);
            }}
          />
        );
      })}
    </ChannelsGroup>
  );
}

function ChannelsSkeleton({ onAdd }: { onAdd: () => void }): ReactNode {
  return (
    <ChannelsGroup onAdd={onAdd} note={RECEIVE_NOTE}>
      <Skeleton>
        {CHANNELS_PENDING.map((row) => <ChannelRowSkeleton key={row.title} title={row.title} subtitle={row.subtitle} />)}
      </Skeleton>
    </ChannelsGroup>
  );
}

export function ChatsPage({ project }: { project: string }): ReactNode {
  const { data, error, refetch } = useStationsQuery();
  useDocumentTitle(LABEL);
  const add = (): void => {
    go({ kind: 'add-chat', project });
  };
  if (data === undefined && error !== null)
    return (
      <Group label={LABEL}>
        <ErrorState title="Could not load the channels" text={queryError(error, 'The agent did not answer.')} onRetry={refetch} />
      </Group>
    );
  if (data === undefined)
    return (
      <Groups>
        <ChannelsSkeleton onAdd={add} />
        <VoiceRowSkeleton project={project} />
        <RecentConversations project={project} />
      </Groups>
    );
  const agent = data.agent;
  if (agent === undefined) return <StateBlock spinner title="Getting ready" text="The agent shows here within seconds." />;
  const accounts = flattenAccounts(data.groups);
  return (
    <Groups>
      <Channels project={project} agentId={agent.id} accounts={accounts} onAdd={add} />
      <VoiceRow project={project} agentId={agent.id} accounts={accounts} />
      <RecentConversations project={project} />
    </Groups>
  );
}
