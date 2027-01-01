import { type ReactNode, startTransition, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { deleteChat, pinChat, type Chat } from '@metro-labs/client/api/chats';
import { ConfirmDialog, useConfirm } from '../DeleteMenu.js';
import { type MenuItem } from '../Dropdown.js';
import { KebabMenu } from '../KebabMenu.js';
import { ShareModal } from './ChatSharing.js';
import { MarkUnreadContext } from './MessageMenu.js';
import { dropChat, leaveUnread, markChat, putChat, refreshChats, saveChat } from '../../lib/chat-queries.js';
import { logError } from '../../lib/log.js';
import { go } from '../../lib/nav.js';
import { useStable } from '../../lib/use-stable.js';

interface ChatActions {
  items: MenuItem[];
  dialogs: ReactNode;
}

export function useRenameChat(chat: Chat): ((title: string) => Promise<void>) | undefined {
  const client = useQueryClient();
  if (!chat.manage) return undefined;
  return (title: string): Promise<void> => saveChat(client, chat.id, { title });
}

export function useChatActions(chat: Chat, current: boolean, onRename: () => void): ChatActions {
  const client = useQueryClient();
  const [sharing, setSharing] = useState(false);
  const removal = useConfirm(() => deleteChat(chat.id), 'The chat was not deleted.', () => {
    if (current) go({ kind: 'chat-home' });
    dropChat(client, chat.id).catch(logError('chat delete'));
  });
  const pin = (): void => {
    pinChat(chat.id, !chat.pinned)
      .then(() => putChat(client, { ...chat, pinned: !chat.pinned }))
      .then(() => refreshChats(client))
      .catch(logError('chat pin'));
  };
  const unread = chat.activity === 'unread';
  const mark = (): void => { markChat(client, chat, !unread, current).catch(logError('chat unread')); };
  const owned: MenuItem[] = [
    { label: 'Rename', icon: 'pencil', onSelect: onRename },
    { label: 'Share', icon: 'users', onSelect: () => { setSharing(true); } },
    { label: 'Delete chat', icon: 'trash', danger: true, onSelect: removal.show },
  ];
  const read: MenuItem = { label: unread ? 'Mark as read' : 'Mark as unread', icon: unread ? 'check' : 'mail', onSelect: mark };
  const items: MenuItem[] = [{ label: chat.pinned ? 'Unpin' : 'Pin', icon: 'pin', onSelect: pin }, read, ...(chat.manage ? owned : [])];
  const dialogs = (
    <>
      {sharing ? <ShareModal chat={chat} onClose={() => { setSharing(false); }} /> : null}
      {removal.open ? <ConfirmDialog confirming={removal} title={chat.title === '' ? 'Delete this chat?' : `Delete ${chat.title}?`} lines={['Every message in it is deleted for everyone who can open it.']} action="Delete" /> : null}
    </>
  );
  return { items, dialogs };
}

export function ChatMenu({ chat, onRename, onSearch, onPhoneBrowser }: { chat: Chat; onRename: () => void; onSearch?: () => void; onPhoneBrowser?: () => void }): ReactNode {
  const { items, dialogs } = useChatActions(chat, true, onRename);
  const search: MenuItem[] = onSearch === undefined ? [] : [{ label: 'Search', icon: 'search', onSelect: () => { startTransition(onSearch); } }];
  const phone: MenuItem[] = onPhoneBrowser === undefined ? [] : [{ label: 'Phone browser', icon: 'globe', onSelect: onPhoneBrowser }];
  return (
    <>
      <KebabMenu label="Chat menu" ghost items={[...search, ...phone, ...items]} />
      {dialogs}
    </>
  );
}

export function MarkUnread({ chat, children }: { chat: Chat; children: ReactNode }): ReactNode {
  const client = useQueryClient();
  const mark = useStable(() => { markChat(client, chat, true, true).catch(logError('chat unread')); });
  useEffect(() => () => { leaveUnread(client, chat.id); }, [client, chat.id]);
  return <MarkUnreadContext.Provider value={mark}>{children}</MarkUnreadContext.Provider>;
}
