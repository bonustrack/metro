import { tg, targetOf } from './accounts.js';
import { appendFile } from '@metro-labs/core/stations/attachments';

interface MediaArgs {
  line: string;
  path: string;
  caption?: string;
  replyTo?: string;
  account?: string;
  name?: string;
}

export async function sendMedia(
  method: string,
  fieldName: string,
  args: Record<string, unknown>,
): Promise<{ accountId: string; message_id: number }> {
  const {
    line,
    path,
    caption,
    replyTo,
    account,
    name: fileName,
  } = args as unknown as MediaArgs;
  const { accountId, chatId, topicId } = targetOf(line, account);
  const form = new FormData();
  form.append('chat_id', String(chatId));
  if (topicId !== undefined) form.append('message_thread_id', String(topicId));
  if (caption) form.append('caption', caption);
  if (replyTo)
    form.append(
      'reply_parameters',
      JSON.stringify({ message_id: Number(replyTo) }),
    );
  const name = fileName ?? path.split('/').pop() ?? fieldName;
  await appendFile(form, fieldName, path, name);
  const r = await tg<{ message_id: number }>(accountId, method, form);
  return { accountId, message_id: r.message_id };
}

export const MEDIA_METHOD_FIELD: Record<
  string,
  { method: string; field: string }
> = {
  image: { method: 'sendPhoto', field: 'photo' },
  voice: { method: 'sendVoice', field: 'voice' },
  audio: { method: 'sendAudio', field: 'audio' },
  video: { method: 'sendVideo', field: 'video' },
  document: { method: 'sendDocument', field: 'document' },
};
