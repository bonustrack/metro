import { memo, type ReactNode, useMemo, useState } from 'react';
import type { ContextMenuPoint } from '@stage-labs/kit/react-native/context-menu';
import type { Chat } from '@metro-labs/client/api/chats';
import type { Organization } from '@metro-labs/client/api/organization';
import type { Server } from '@metro-labs/client/api/servers';
import { activeAccount } from '@metro-labs/client/auth/account';
import { routeHash } from '@metro-labs/client/route';
import type { ChatListField, ChatListView } from '@metro-labs/core/chat-tags';
import { PointMenu } from '../Dropdown.js';
import { useRenameEdit } from '../ui/InlineRename.js';
import { useChatActions, useRenameChat } from './ChatMenu.js';
import { ChatRow } from './ChatRow.js';
import { titleOf } from './ChatTop.js';
import { PinItem } from './PinDrag.js';
import { useDraftMap } from '../../lib/chat-drafts.js';
import { hasChatField } from '../../lib/chat-fields.js';
import { useChatPreviews } from '../../lib/chat-queries.js';
import { useOrganizationQuery, useServersQuery } from '../../lib/queries.js';

export interface RowContext {
  query: string;
  fields?: readonly ChatListField[];
  drafts: Readonly<Record<string, string>>;
  me: string | null;
  org?: Organization;
  servers?: readonly Server[];
}

export function useRowContext(view: ChatListView, query: string): RowContext {
  const showLastMessage = hasChatField(view.fields, 'lastMessage');
  useChatPreviews(showLastMessage);
  const draftMap = useDraftMap(showLastMessage);
  const org = useOrganizationQuery().data;
  const servers = useServersQuery().data;
  const me = activeAccount()?.user.id ?? null;
  return useMemo(() => ({ query, fields: view.fields, drafts: draftMap, me, org, servers }), [query, view.fields, draftMap, me, org, servers]);
}

interface ChatLineProps {
  chat: Chat;
  selected: boolean;
  row: RowContext;
}

interface CardPress {
  href: string;
  onPress: () => void;
}

interface LineParts {
  row: ReactNode;
  popups: ReactNode;
  lit: boolean;
  openMenu: (at: ContextMenuPoint) => void;
}

export function useChatLine({ chat, selected, row: context }: ChatLineProps, card?: CardPress): LineParts {
  const [menuAt, setMenuAt] = useState<ContextMenuPoint | null>(null);
  const edit = useRenameEdit();
  const rename = useRenameChat(chat);
  const [saving, setSaving] = useState<string | null>(null);
  const save = rename === undefined ? undefined : async (name: string): Promise<void> => {
    setSaving(name);
    await rename(name).finally(() => { setSaving(null); });
  };
  const { items, dialogs } = useChatActions(chat, selected, () => { edit.set(titleOf(chat)); });
  const lit = selected || menuAt !== null;
  const row = (
    <ChatRow chat={chat} title={saving ?? titleOf(chat)} query={context.query} fields={context.fields} draft={context.drafts[chat.id]} me={context.me} org={context.org} servers={context.servers}
      selected={lit} card={card !== undefined} href={card?.href ?? routeHash({ kind: 'chat', id: chat.id })} onPress={card?.onPress} onContextMenu={setMenuAt}
      rename={save === undefined ? undefined : { edit, label: 'Rename this chat', onRename: save }} />
  );
  const popups = (
    <>
      {menuAt === null ? null : <PointMenu at={menuAt} items={items} onClose={() => { setMenuAt(null); }} />}
      {dialogs}
    </>
  );
  return { row, popups, lit, openMenu: setMenuAt };
}

export const ChatLine = memo(function ChatLine({ sortable = false, ...props }: ChatLineProps & { sortable?: boolean }): ReactNode {
  const { row, popups, openMenu } = useChatLine(props);
  return (
    <>
      {sortable ? <PinItem id={props.chat.id} onHold={openMenu}>{row}</PinItem> : row}
      {popups}
    </>
  );
});
