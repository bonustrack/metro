import { accounts, tg, targetOf } from './accounts.js';
import { errMsg } from '@metro-labs/core/log';
import { messagingAliases } from '@metro-labs/core/stations/messaging-normalize';
import {
  adminMemberList,
  inaccessibleMemberList,
  type TgChatMember,
} from './members.js';
import { makeStation, respond, type StationHandler } from '@metro-labs/core/stations/station-runtime';
import { emitOutboundText } from '@metro-labs/core/stations/train-events';
import { mediaKindOf } from './attachments.js';
import { MEDIA_METHOD_FIELD, sendMedia } from './media-actions.js';
import { readProfile, setProfile } from './profile.js';
import { listChannels } from './channels.js';

const meCache = new Map<string, { id: number; username: string | null }>();
async function getMe(
  accountId: string,
): Promise<{ id: number; username: string | null } | null> {
  const cached = meCache.get(accountId);
  if (cached) return cached;
  try {
    const me = await tg<{ id: number; username?: string }>(
      accountId,
      'getMe',
      {},
      10_000,
    );
    const v = { id: me.id, username: me.username ?? null };
    meCache.set(accountId, v);
    return v;
  } catch {
    return null;
  }
}

async function listAccounts(id: string): Promise<void> {
  const list = await Promise.all(
    [...accounts.values()].map(async (a) => {
      const me = await getMe(a.cfg.id);
      const username = me?.username ?? null;
      return {
        id: a.cfg.id,
        handle: username === null ? null : `@${username}`,
        url: username === null ? null : `https://t.me/${username}`,
        botId: me?.id ?? null,
        username,
      };
    }),
  );
  respond(id, { result: { accounts: list } });
}

interface SendArgs {
  line: string;
  text: string;
  replyTo?: string;
  account?: string;
  attachments?: {
    kind?: string;
    path?: string;
    mime?: string;
    name?: string;
  }[];
}

type WireAttachment = NonNullable<SendArgs['attachments']>[number];

const attachmentKind = (att: WireAttachment): string =>
  mediaKindOf(att.kind, att.mime, att.path ?? att.name);

async function sendOneAttachment(
  a: SendArgs,
  att: WireAttachment,
  caption: string | undefined,
): Promise<{ accountId: string; message_id: number; kind: string }> {
  const kind = attachmentKind(att);
  const mf = MEDIA_METHOD_FIELD[kind];
  if (!mf) throw new Error(`telegram-bot cannot send a '${kind}' attachment`);
  const sent = await sendMedia(mf.method, mf.field, {
    line: a.line,
    path: att.path,
    caption,
    replyTo: a.replyTo,
    account: a.account,
    name: att.name,
  });
  return { ...sent, kind };
}

const captionLabel = (caption: string | undefined, kind: string): string =>
  caption !== undefined && caption !== '' ? caption : `[${kind}]`;

async function sendAttachments(id: string, a: SendArgs): Promise<void> {
  const { line, text, replyTo, attachments = [] } = a;
  let last: { accountId: string; message_id: number } | undefined;
  const delivered: string[] = [];
  for (let i = 0; i < attachments.length; i++) {
    const att = attachments[i];
    if (!att) continue;
    const caption = i === 0 ? text : undefined;
    const sent = await sendOneAttachment(a, att, caption);
    last = sent;
    delivered.push(sent.kind);
    emitOutboundText(
      'telegram-bot',
      sent.accountId,
      line,
      String(sent.message_id),
      captionLabel(caption, sent.kind),
      replyTo,
    );
  }
  if (!last) throw new Error('no attachments were sent');
  respond(id, {
    result: {
      messageId: String(last.message_id),
      account: last.accountId,
      attachments: delivered,
    },
  });
}

async function send(id: string, args: Record<string, unknown>): Promise<void> {
  const a = args as unknown as SendArgs;
  if (a.attachments?.length) {
    await sendAttachments(id, a);
    return;
  }
  const { line, text, replyTo, account } = a;
  const { accountId, chatId, topicId } = targetOf(line, account);
  const body: Record<string, unknown> = { chat_id: chatId, text };
  if (topicId !== undefined) body.message_thread_id = topicId;
  if (replyTo) body.reply_parameters = { message_id: Number(replyTo) };
  const sent = await tg<{ message_id: number }>(accountId, 'sendMessage', body);
  emitOutboundText('telegram-bot', accountId, line, String(sent.message_id), text, replyTo);
  respond(id, { result: { messageId: String(sent.message_id), account: accountId } });
}

async function react(id: string, args: Record<string, unknown>): Promise<void> {
  const { line, messageId, emoji, account } = args as {
    line: string;
    messageId: string;
    emoji: string;
    account?: string;
  };
  const { accountId, chatId } = targetOf(line, account);
  await tg(accountId, 'setMessageReaction', {
    chat_id: chatId,
    message_id: Number(messageId),
    reaction: emoji ? [{ type: 'emoji', emoji }] : [],
  });
  respond(id, { result: { ok: true, account: accountId } });
}

async function typing(id: string, args: Record<string, unknown>): Promise<void> {
  const { line, account } = args as { line: string; account?: string };
  const { accountId, chatId, topicId } = targetOf(line, account);
  const body: Record<string, unknown> = { chat_id: chatId, action: 'typing' };
  if (topicId !== undefined) body.message_thread_id = topicId;
  await tg(accountId, 'sendChatAction', body);
  respond(id, { result: { ok: true, account: accountId } });
}

async function edit(id: string, args: Record<string, unknown>): Promise<void> {
  const { line, messageId, text, account } = args as {
    line: string;
    messageId: string;
    text: string;
    account?: string;
  };
  const { accountId, chatId } = targetOf(line, account);
  await tg(accountId, 'editMessageText', {
    chat_id: chatId,
    message_id: Number(messageId),
    text,
  });
  respond(id, { result: { ok: true, account: accountId } });
}

async function remove(id: string, args: Record<string, unknown>): Promise<void> {
  const { line, messageId, account } = args as {
    line: string;
    messageId: string;
    account?: string;
  };
  const { accountId, chatId } = targetOf(line, account);
  await tg(accountId, 'deleteMessage', {
    chat_id: chatId,
    message_id: Number(messageId),
  });
  respond(id, { result: { ok: true, account: accountId } });
}

async function listMembers(
  id: string,
  args: Record<string, unknown>,
): Promise<void> {
  const { line, account } = args as { line: string; account?: string };
  const { accountId, chatId } = targetOf(line, account);
  let admins: TgChatMember[];
  try {
    admins = await tg<TgChatMember[]>(accountId, 'getChatAdministrators', {
      chat_id: chatId,
    });
  } catch (e) {
    respond(id, { result: inaccessibleMemberList(errMsg(e)) });
    return;
  }
  const total = await tg<number>(accountId, 'getChatMemberCount', { chat_id: chatId }).catch(() => null);
  respond(id, { result: adminMemberList(admins, total) });
}

const HANDLERS: Record<string, StationHandler> = {
  accounts: listAccounts,
  send,
  react,
  typing,
  edit,
  delete: remove,
  listMembers,
  listChannels,
  set_profile: setProfile,
  profile: readProfile,
};

export const handleCall = makeStation({
  handlers: HANDLERS,
  normalize: messagingAliases(),
});
