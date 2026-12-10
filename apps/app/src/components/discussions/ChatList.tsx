import { type ReactNode, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import type { ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import type { Chat } from '@metro-labs/client/api/chats';
import { routeHash } from '@metro-labs/client/route';
import { PointMenu } from '../Dropdown.js';
import { ErrorState } from '../ui/ErrorState.js';
import { LineRow, LineRowSkeleton } from '../ui/LineRow.js';
import { RoundButton } from '../ui/RoundButton.js';
import { Skeleton, SkeletonText } from '../ui/Skeleton.js';
import { PANE_GUTTER } from '../ui/sizes.js';
import { ListPane } from '../shell/ListPane.js';
import { ActivityDot } from './ActivityDot.js';
import { useChatActions, useRenameChat } from './ChatMenu.js';
import { useRenameEdit } from '../ui/InlineRename.js';
import { useChatsQuery } from '../../lib/chat-queries.js';
import { listTime } from '../../lib/chat-words.js';
import { go } from '../../lib/nav.js';
import { queryError } from '../../lib/queries.js';

const newChat = (): void => { go({ kind: 'chat-new' }); };

function NewChatButton(): ReactNode {
  return <RoundButton label="New chat" icon="compose" onPress={newChat} />;
}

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

function Section({ label, chats, selected }: { label: string; chats: Chat[]; selected: string | null }): ReactNode {
  if (chats.length === 0) return null;
  return (
    <SectionFrame label={<Text size="2xs" color="secondary" style={styles.caps}>{label}</Text>}>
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
      <Section label="Pinned" chats={data.filter((c) => c.pinned)} selected={selected} />
      <Section label="Recent" chats={data.filter((c) => !c.pinned)} selected={selected} />
    </Column>
  );
}

export function ChatList({ selected = null }: { selected?: string | null }): ReactNode {
  return (
    <ListPane title="Chats" home={{ label: 'Metro', to: routeHash({ kind: 'chat-home' }) }} action={<NewChatButton />}>
      <Body selected={selected} />
    </ListPane>
  );
}
