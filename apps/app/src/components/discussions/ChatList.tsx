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
import { RouteLink } from '../RouteLink.js';
import { ErrorState } from '../ui/ErrorState.js';
import { Rows } from '../ui/Group.js';
import { Item } from '../ui/Item.js';
import { RoundButton } from '../ui/RoundButton.js';
import { RowsSkeleton, SkeletonLine } from '../ui/RowsSkeleton.js';
import { PANE_GUTTER } from '../ui/sizes.js';
import { StateBlock } from '../ui/StateBlock.js';
import { ListPane } from '../shell/ListPane.js';
import { TabRoot } from '../shell/TabRoot.js';
import { ActivityDot } from './ActivityDot.js';
import { useChatActions } from './ChatMenu.js';
import { useChatsQuery } from '../../lib/chat-queries.js';
import { listTime } from '../../lib/chat-words.js';
import { go } from '../../lib/nav.js';
import { queryError } from '../../lib/queries.js';
import { SHRINK } from '../../lib/style.js';
import { useDocumentTitle } from '../../lib/title.js';

const EMPTY = 'Start a chat with one of your agents. It answers here, and you can come back to it any time.';

const newChat = (): void => { go({ kind: 'chat-new' }); };

function NewChatButton(): ReactNode {
  return <RoundButton label="New chat" icon="compose" onPress={newChat} />;
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, paddingHorizontal: PANE_GUTTER, minHeight: 42 },
  caps: { letterSpacing: 1, textTransform: 'uppercase' },
});

const PLACEHOLDERS = [180, 140, 200, 120];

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

function ChatLine({ chat, selected }: { chat: Chat; selected: boolean }): ReactNode {
  const palette = useKitPalette();
  const [menuAt, setMenuAt] = useState<ContextMenuPoint | null>(null);
  const { items, dialogs } = useChatActions(chat, selected);
  const frame = StyleSheet.flatten([styles.line, selected || menuAt !== null ? { backgroundColor: palette.border } : null]);
  const title = titleOf(chat);
  return (
    <>
      <RouteLink to={routeHash({ kind: 'chat', id: chat.id })} label={title} style={frame} onContextMenu={setMenuAt}>
        <Text size="md" numberOfLines={1} style={SHRINK}>{title}</Text>
        <Column weight={1} />
        <Trailing chat={chat} selected={selected} />
      </RouteLink>
      {menuAt === null ? null : <PointMenu at={menuAt} items={items} onClose={() => { setMenuAt(null); }} />}
      {dialogs}
    </>
  );
}

function ChatRow({ chat, pane, selected }: { chat: Chat; pane: boolean; selected: boolean }): ReactNode {
  if (pane) return <ChatLine chat={chat} selected={selected} />;
  return <Item title={titleOf(chat)} trailing={<Trailing chat={chat} selected={false} />} href={routeHash({ kind: 'chat', id: chat.id })} />;
}

function Section({ label, chats, pane, selected }: { label: string; chats: Chat[]; pane: boolean; selected: string | null }): ReactNode {
  if (chats.length === 0) return null;
  const rows = chats.map((chat) => <ChatRow key={chat.id} chat={chat} pane={pane} selected={chat.id === selected} />);
  return (
    <Column>
      <Column padding={{ x: pane ? PANE_GUTTER : 0, top: 4, bottom: 8 }}>
        <Text size="2xs" color="secondary" style={styles.caps}>{label}</Text>
      </Column>
      {pane ? rows : <Rows>{rows}</Rows>}
    </Column>
  );
}

function LinesSkeleton(): ReactNode {
  return (
    <Column>
      {PLACEHOLDERS.map((width) => (
        <Row key={width} align="center" minHeight={42} padding={{ x: PANE_GUTTER, y: 9 }}>
          <SkeletonLine width={width} />
        </Row>
      ))}
    </Column>
  );
}

function Body({ pane, selected }: { pane: boolean; selected: string | null }): ReactNode {
  const { data, error, refetch } = useChatsQuery();
  if (error !== null && data === undefined)
    return (
      <Column padding={pane ? { x: PANE_GUTTER, top: 12 } : undefined}>
        <ErrorState title="Could not load the chats" text={queryError(error, 'metro.box did not answer.')} onRetry={refetch} />
      </Column>
    );
  if (data === undefined) return pane ? <LinesSkeleton /> : <RowsSkeleton rows={4} leading={false} trailing />;
  if (data.length === 0)
    return pane ? (
      <Column padding={{ x: PANE_GUTTER, top: 4 }}>
        <Text size="xs" color="secondary">No chat yet.</Text>
      </Column>
    ) : (
      <StateBlock icon="chat" title="No chat yet" text={EMPTY} action={{ label: 'New chat', primary: true, onPress: newChat }} />
    );
  return (
    <Column gap={20}>
      <Section label="Pinned" chats={data.filter((c) => c.pinned)} pane={pane} selected={selected} />
      <Section label="Recent" chats={data.filter((c) => !c.pinned)} pane={pane} selected={selected} />
    </Column>
  );
}

export function ChatList({ pane, selected = null }: { pane: boolean; selected?: string | null }): ReactNode {
  if (pane)
    return (
      <ListPane title="Chats" action={<NewChatButton />}>
        <Body pane selected={selected} />
      </ListPane>
    );
  return <ChatsRoot />;
}

function ChatsRoot(): ReactNode {
  useDocumentTitle('Chats');
  return (
    <TabRoot title="Chats" action={<NewChatButton />}>
      <Body pane={false} selected={null} />
    </TabRoot>
  );
}
