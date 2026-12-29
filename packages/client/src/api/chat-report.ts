import type { ReportReason } from '@metro-labs/core/chat-report';
import { chatUrl } from './chats.js';
import { call, json } from './client.js';

export async function reportReply(chat: string, message: string, reason: ReportReason): Promise<void> {
  await call({ method: 'POST', base: `${chatUrl(chat)}/messages/${encodeURIComponent(message)}/report`, ...json({ reason }) });
}
