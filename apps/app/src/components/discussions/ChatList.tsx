import { type ReactNode, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import type { Chat } from '@metro-labs/client/api/chats';
import { routeHash } from '@metro-labs/client/route';
import { PointMenu } from '../Dropdown.js';
import { ErrorState } from '../ui/ErrorState.js';
import { LineRow, LineRowSkeleton } from '../ui/LineRow.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { NavRow } from '../ui/NavRow.js';
import { ListPane } from '../shell/ListPane.js';
import { Icon } from '../Icon.js';
import { ActivityDot } from './ActivityDot.js';
import { useChatActions, useRenameChat } from './ChatMenu.js';
import { useRenameEdit } from '../ui/InlineRename.js';
import { useChatsQuery } from '../../lib/chat-queries.js';
import { listTime } from '../../lib/chat-words.js';
import { queryError } from '../../lib/queries.js';

export type ChatNav = 'new-chat' | 'scheduled' | null;

const NEW_CHAT = routeHash({ kind: 'chat-new' });
const SCHEDULED = routeHash({ kind: 'org-scheduled' });

const styles = StyleSheet.create({
  caps: { letterSpacing: 1, textTransform: 'uppercase' },
});

const LABEL_PENDING = 52;
const ROWS_PENDING = [
  { title: 216, time: 22 },
  { title: 172, time: 29 },
  { title: 236, time: 20 },
  { title: 128, time: 27 },
  { title: 200, time: 23 },
  { title: 92, time: 29 },
  { title: 184, time: 20 },
  { title: 148, time: 22 },
] as const;

const titleOf = (chat: Chat): string => (chat.title === '' ? 'Chat' : chat.title);

function Trailing({ chat, selected }: { chat: Chat; selected: boolean }): ReactNode {
  const activity = selected && chat.activity === 'unread' ? null : chat.activity;
  return (
    <Row align="center" gap={8}>
      <Text size="3xs" color="secondary">{listTime(chat.updatedAt)}</Text>
      {activity === null ? null : <ActivityDot activity={activity} />}
    </Row>
  );
}

function PinMark(): ReactNode {
  return <Icon name="thumbtack" size={ICON_SIZE.sm} color={useKitPalette().sub} />;
}

function ChatLine({ chat, selected }: { chat: Chat; selected: boolean }): ReactNode {
  const [menuAt, setMenuAt] = useState<ContextMenuPoint | null>(null);
  const edit = useRenameEdit();
  const rename = useRenameChat(chat);
  const [saving, setSaving] = useState<string | null>(null);
  const save = rename === undefined ? undefined : async (name: string): Promise<void> => {
    setSaving(name);
    await rename(name).finally(() => { setSaving(null); });
  };
  const { items, dialogs } = useChatActions(chat, selected, () => { edit.set(titleOf(chat)); });
  return (
    <>
      <LineRow title={saving ?? titleOf(chat)} trailing={<Trailing chat={chat} selected={selected} />} selected={selected || menuAt !== null} href={routeHash({ kind: 'chat', id: chat.id })} onContextMenu={setMenuAt}
        rename={save === undefined ? undefined : { edit, label: 'Rename this chat', onRename: save }} />
      {menuAt === null ? null : <PointMenu at={menuAt} items={items} onClose={() => { setMenuAt(null); }} />}
      {dialogs}
    </>
  );
}

function SectionFrame({ label, children }: { label: ReactNode; children: ReactNode }): ReactNode {
  return (
    <Column>
      <Column padding={{ x: PANE_GUTTER, top: 4, bottom: 8 }}>{label}</Column>
      {children}
    </Column>
  );
}

function Section({ label, pinned = false, chats, selected }: { label: string; pinned?: boolean; chats: Chat[]; selected: string | null }): ReactNode {
  if (chats.length === 0) return null;
  const title = <Text size="2xs" color="secondary" style={styles.caps}>{label}</Text>;
  return (
    <SectionFrame label={pinned ? <Row align="center" gap={6}><PinMark />{title}</Row> : title}>
      {chats.map((chat) => <ChatLine key={chat.id} chat={chat} selected={chat.id === selected} />)}
    </SectionFrame>
  );
}

function ChatsSkeleton(): ReactNode {
  return (
    <Skeleton>
      <SectionFrame label={<SkeletonText size="2xs" width={LABEL_PENDING} />}>
        {ROWS_PENDING.map((row) => <LineRowSkeleton key={row.title} title={row.title} trailing={<SkeletonText size="3xs" width={row.time} />} />)}
      </SectionFrame>
    </Skeleton>
  );
}

function Body({ selected }: { selected: string | null }): ReactNode {
  const { data, error, refetch } = useChatsQuery();
  if (error !== null && data === undefined)
    return (
      <Column padding={{ x: PANE_GUTTER, top: 12 }}>
        <ErrorState title="Could not load the chats" text={queryError(error, 'metro.box did not answer.')} onRetry={refetch} />
      </Column>
    );
  if (data === undefined) return <ChatsSkeleton />;
  if (data.length === 0)
    return (
      <Column padding={{ x: PANE_GUTTER, top: 4 }}>
        <Text size="xs" color="secondary">No chat yet.</Text>
      </Column>
    );
  return (
    <Column gap={20}>
      <Section label="Pinned" pinned chats={data.filter((c) => c.pinned)} selected={selected} />
      <Section label="Recent" chats={data.filter((c) => !c.pinned)} selected={selected} />
    </Column>
  );
}

export function ChatList({ selected = null, nav = null }: { selected?: string | null; nav?: ChatNav }): ReactNode {
  return (
    <ListPane title="Chats" home={{ label: 'Metro', to: routeHash({ kind: 'chat-home' }) }}>
      <Column gap={12}>
        <Column>
          <NavRow title="New chat" icon="compose" selected={nav === 'new-chat'} href={NEW_CHAT} />
          <NavRow title="Scheduled" icon="clock" selected={nav === 'scheduled'} href={SCHEDULED} />
        </Column>
        <Body selected={selected} />
      </Column>
    </ListPane>
  );
}
