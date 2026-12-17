import { type ReactNode, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { changeChat, deleteChat, pinChat, type Chat } from '@metro-labs/client/api/chats';
import { ConfirmDialog, useConfirm } from '../DeleteMenu.js';
import { type MenuItem } from '../Dropdown.js';
import { KebabMenu } from '../KebabMenu.js';
import { ShareModal } from './ChatSharing.js';
import { dropChat, putChat, refreshChat, refreshChats } from '../../lib/chat-queries.js';
import { logError } from '../../lib/log.js';
import { go } from '../../lib/nav.js';

interface ChatActions {
  items: MenuItem[];
  dialogs: ReactNode;
}

export function useRenameChat(chat: Chat): ((title: string) => Promise<void>) | undefined {
  const client = useQueryClient();
  if (!chat.manage) return undefined;
  return async (title: string): Promise<void> => {
    await putChat(client, await changeChat(chat.id, { title }));
    refreshChat(client, chat.id).catch(logError('chat refresh'));
  };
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
  const owned: MenuItem[] = [
    { label: 'Rename', icon: 'pencil', onSelect: onRename },
    { label: 'Share', icon: 'users', onSelect: () => { setSharing(true); } },
    { label: 'Delete chat', icon: 'trash', danger: true, onSelect: removal.show },
  ];
  const items: MenuItem[] = [{ label: chat.pinned ? 'Unpin' : 'Pin', icon: 'pin', onSelect: pin }, ...(chat.manage ? owned : [])];
  const dialogs = (
    <>
      {sharing ? <ShareModal chat={chat} onClose={() => { setSharing(false); }} /> : null}
      {removal.open ? <ConfirmDialog confirming={removal} title={chat.title === '' ? 'Delete this chat?' : `Delete ${chat.title}?`} lines={['Every message in it is deleted for everyone who can open it.']} action="Delete" /> : null}
    </>
  );
  return { items, dialogs };
}

export function ChatMenu({ chat, onRename }: { chat: Chat; onRename: () => void }): ReactNode {
  const { items, dialogs } = useChatActions(chat, true, onRename);
  return (
    <>
      <KebabMenu label="Chat menu" ghost items={items} />
      {dialogs}
    </>
  );
}
