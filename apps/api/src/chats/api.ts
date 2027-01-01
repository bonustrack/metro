import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody } from '@metro-labs/http/api-http';
import type { ChatTagKind } from '@metro-labs/core/chat-tags';
import type { KeySource } from '@metro-labs/http/user-token';
import { handleTable, ID, type TableRoute } from '../server-route.js';
import { ephemeralTicket } from './ephemeral.js';
import { readEarlier } from './history.js';
import { createChat, listChats, listChatTitles, readChatWindow, type ChatsDeps } from './read.js';
import { readNotes } from './notes.js';
import { reportReply } from './report.js';
import { answerRead, readAskOf } from './since.js';
import { addOrgTag, changeChatTags, listChatTags, listTagUsage, removeOrgTag, renameOrgTag } from './tags.js';
import { readChatView, readFavoriteModels, saveChatView, saveFavoriteModel } from './view.js';
import { postMessage, retryTicket, watchTicket } from './send.js';
import { stopAll } from './stop.js';
import { removeMessage } from './withdraw.js';
import { changeChat, markChat, orderPinnedChats, pinChat, placeChat, removeChat } from './write.js';

const BODY_MAX = 128 * 1024;

export interface ChatsApiDeps extends ChatsDeps {
  keys: KeySource;
}

const body = (req: IncomingMessage): Promise<unknown> => readJsonBody(req, BODY_MAX);

const kindOf = (raw: string | undefined): ChatTagKind => (raw === 'project' || raw === 'status' ? raw : 'label');

const ROUTES: TableRoute<ChatsApiDeps>[] = [
  {
    path: /^\/api\/chats\/?$/,
    methods: {
      GET: (deps, caller, _p, req) => listChats(deps, caller, /[?&]preview=1(?:&|$)/.test(req.url ?? '')),
      POST: async (deps, caller, _p, req) => createChat(deps, caller, await body(req)),
    },
  },
  {
    path: /^\/api\/chats\/ephemeral$/,
    methods: {
      POST: async (deps, caller, _p, req) => ephemeralTicket(deps, caller, await body(req)),
    },
  },
  {
    path: new RegExp(`^/api/chats/${ID}$`),
    methods: {
      GET: async (deps, caller, [id = ''], req) => {
        const url = req.url ?? '';
        const { page, window } = await readChatWindow(deps, caller, id, !/[?&]seen=0(?:&|$)/.test(url), /[?&]events=1(?:&|$)/.test(url));
        return answerRead(page, window, readAskOf(url));
      },
      PATCH: async (deps, caller, [id = ''], req) => changeChat(deps, caller, id, await body(req)),
      DELETE: (deps, caller, [id = '']) => removeChat(deps, caller, id),
    },
  },
  {
    path: /^\/api\/chats\/titles$/,
    methods: { GET: (deps, caller) => listChatTitles(deps, caller) },
  },
  {
    path: /^\/api\/chats\/pins$/,
    methods: { PUT: async (deps, caller, _p, req) => orderPinnedChats(deps, caller, await body(req)) },
  },
  {
    path: /^\/api\/chats\/view$/,
    methods: {
      GET: (deps, caller) => readChatView(deps, caller),
      PUT: async (deps, caller, _p, req) => saveChatView(deps, caller, await body(req)),
    },
  },
  {
    path: /^\/api\/chats\/view\/favorites$/,
    methods: {
      GET: (deps, caller) => readFavoriteModels(deps, caller),
      PUT: async (deps, caller, _p, req) => saveFavoriteModel(deps, caller, await body(req)),
    },
  },
  {
    path: new RegExp(`^/api/chats/${ID}/pin$`),
    methods: {
      PUT: (deps, caller, [id = '']) => pinChat(deps, caller, id, true),
      DELETE: (deps, caller, [id = '']) => pinChat(deps, caller, id, false),
    },
  },
  {
    path: new RegExp(`^/api/chats/${ID}/unread$`),
    methods: {
      PUT: (deps, caller, [id = '']) => markChat(deps, caller, id, true),
      DELETE: (deps, caller, [id = '']) => markChat(deps, caller, id, false),
    },
  },
  {
    path: /^\/api\/chat-tags\/?$/,
    methods: { GET: (deps, caller) => listChatTags(deps, caller) },
  },
  {
    path: /^\/api\/chat-tags\/usage$/,
    methods: { GET: (deps, caller) => listTagUsage(deps, caller) },
  },
  {
    path: /^\/api\/chat-tags\/(project|status|label)$/,
    methods: { POST: async (deps, caller, [kind], req) => addOrgTag(deps, caller, kindOf(kind), await body(req)) },
  },
  {
    path: /^\/api\/chat-tags\/(project|status|label)\/([^/]{1,400})$/,
    methods: {
      PATCH: async (deps, caller, [kind, name = ''], req) => renameOrgTag(deps, caller, kindOf(kind), name, await body(req)),
      DELETE: (deps, caller, [kind, name = '']) => removeOrgTag(deps, caller, kindOf(kind), name),
    },
  },
  {
    path: new RegExp(`^/api/chats/${ID}/tags$`),
    methods: { PUT: async (deps, caller, [id = ''], req) => changeChatTags(deps, caller, id, await body(req)) },
  },
  {
    path: new RegExp(`^/api/chats/${ID}/place$`),
    methods: { PUT: async (deps, caller, [id = ''], req) => placeChat(deps, caller, id, await body(req)) },
  },
  {
    path: new RegExp(`^/api/chats/${ID}/messages$`),
    methods: {
      GET: (deps, caller, [id = ''], req) => readEarlier(deps, caller, id, req.url ?? ''),
      POST: async (deps, caller, [id = ''], req) => postMessage(deps, caller, id, await body(req)),
    },
  },
  {
    path: new RegExp(`^/api/chats/${ID}/messages/${ID}$`),
    methods: { DELETE: (deps, caller, [id = '', message = '']) => removeMessage(deps, caller, id, message) },
  },
  {
    path: new RegExp(`^/api/chats/${ID}/messages/${ID}/ticket$`),
    methods: { POST: async (deps, caller, [id = '', message = ''], req) => retryTicket(deps, caller, id, message, await body(req)) },
  },
  {
    path: new RegExp(`^/api/chats/${ID}/messages/${ID}/report$`),
    methods: { POST: async (deps, caller, [id = '', message = ''], req) => reportReply(deps, caller, id, message, await body(req)) },
  },
  {
    path: new RegExp(`^/api/chats/${ID}/notes$`),
    methods: { GET: (deps, caller, [id = '']) => readNotes(deps, caller, id) },
  },
  {
    path: new RegExp(`^/api/chats/${ID}/ticket$`),
    methods: { POST: async (deps, caller, [id = ''], req) => watchTicket(deps, caller, id, await body(req)) },
  },
  {
    path: new RegExp(`^/api/chats/${ID}/stop$`),
    methods: { POST: (deps, caller, [id = '']) => stopAll(deps, caller, id) },
  },
];

export function handleChatsApiRequest(req: IncomingMessage, res: ServerResponse, deps: ChatsApiDeps): boolean {
  return handleTable(req, res, deps, ROUTES, { label: 'chats', plainErrors: true });
}
