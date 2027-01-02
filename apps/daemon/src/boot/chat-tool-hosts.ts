import { ApiError } from '@metro-labs/http/api-error';
import { deliverBetween } from '../chat/between.js';
import type { FilePulls } from '../chat/file-pulls.js';
import { CHAT_ID_RE, type ChatFiles } from '../chat/files.js';
import type { ChatTurns } from '../chat/turns.js';
import { Browsers } from '../browser/browsers.js';
import { Phones } from '../browser/phones.js';
import { setBrowserHost } from '../mcp/browser-tool.js';
import { browserAllowed, postChatNotes, postChatSessions, postChatTags, postChatTitle } from '../connectors/chat-reply.js';
import { setChatToolsHost } from '../mcp/chat-tools.js';
import { setNotesHost } from '../mcp/notes-tool.js';
import { setSessionToolsHost } from '../mcp/session-tools.js';

const kept = <T>(turns: ChatTurns, chat: string, refusal: string, step: () => Promise<T>): Promise<T> => (turns.isEphemeral(chat) ? Promise.reject(new ApiError(refusal, 403)) : step());

export function installChatTools(turns: ChatTurns, files: ChatFiles, pulls: FilePulls, rooms: ReadonlySet<string>): { browsers: Browsers; phones: Phones } {
  const browsers = new Browsers({ show: turns.browser, allowed: browserAllowed });
  const phones = new Phones({ allowed: browserAllowed });
  const chatOf = (stream: string): string | null => {
    const chat = turns.chatOfStream(stream);
    return chat === null || turns.isEphemeral(chat) ? null : chat;
  };
  setBrowserHost({
    actor: (stream) => {
      const turn = turns.videoTurn(stream);
      const by = turn?.users[0];
      return turn && by ? { chat: turn.chat, by, stream, turn: turn.after } : null;
    },
    run: (actor, command) => browsers.run(actor, command),
    phone: (actor, command) => phones.run(actor, command),
  });
  setChatToolsHost({
    chatOf: turns.chatOfStream,
    poll: turns.poll,
    rename: (chat, title) => kept(turns, chat, 'Private chats cannot be renamed.', () => postChatTitle(chat, title)),
    tags: (chat, change) => kept(turns, chat, 'Private chats cannot be tagged.', () => postChatTags(chat, change)),
    check: (path) => files.check(path),
  });
  setNotesHost({ chatOf, shared: (stream) => rooms.has(chatOf(stream) ?? ''), call: (chat, change) => postChatNotes(chat, change) });
  setSessionToolsHost({
    chatOf,
    call: postChatSessions,
    file: async (chat, id) => (CHAT_ID_RE.test(id) ? ((await pulls.get(chat, id))?.path ?? null) : null),
    deliver: (sent, by, text) => deliverBetween(turns, sent, by, text),
  });
  return { browsers, phones };
}
