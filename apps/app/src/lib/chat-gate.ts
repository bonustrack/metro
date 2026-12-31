import type { Chat } from '@metro-labs/client/api/chats';
import type { Server, ServerStatus } from '@metro-labs/client/api/servers';
import { chatGate, type ChatGate } from './chat-queries.js';

export const READ_ONLY: ChatGate = { kind: 'closed', why: 'You can read this chat. Only people with write access send messages.' };

export const gateOf = (chat: Pick<Chat, 'access'>, server: Server | undefined, status: ServerStatus | undefined): ChatGate => (chat.access === 'read' ? READ_ONLY : chatGate(server, status));

export const closedWhy = (gate: ChatGate): string | null => (gate.kind === 'closed' && gate !== READ_ONLY ? gate.why : null);
