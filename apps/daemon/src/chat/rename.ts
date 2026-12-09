import { CHAT_TITLE_MAX } from '@metro-labs/core/chat';
import { errMsg, log } from '@metro-labs/core/log';

export type RenameChat = (chat: string, title: string) => Promise<void>;

export function renameFromLine(chat: string, raw: unknown, rename: RenameChat | undefined): void {
  const title = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (title === '' || title.length > CHAT_TITLE_MAX || rename === undefined) return;
  rename(chat, title).catch((err: unknown) => {
    log.warn({ chat, err: errMsg(err) }, 'chat: metro.box did not rename the chat');
  });
}
