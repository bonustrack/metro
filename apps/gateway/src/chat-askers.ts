import type { IncomingMessage } from 'node:http';
import { parseId } from '@metro-labs/core/ids';
import { WORKER_SCOPE_HEADER } from '@metro-labs/core/worker-choice';
import { CHAT_MCP_HEADER, CHAT_MODEL_HEADER, CHAT_USERS_HEADER } from '@metro-labs/core/chat';
import { errMsg, log } from '@metro-labs/core/log';
import { chatUsersOfHeader } from '@metro-labs/http/mcp-server-protocol';
import type { Caller } from './callers.js';

export type AskersMayPick = (owner: string, users: readonly string[]) => Promise<boolean>;

function allowed(caller: Caller, users: readonly string[], mayPick: AskersMayPick): Promise<boolean> {
  return mayPick(caller.owner, users).catch((err: unknown) => {
    log.warn({ agent: caller.agent, err: errMsg(err) }, 'gateway: who may use the gateway in this chat could not be read, so the model picked for the chat is not used');
    return false;
  });
}

export async function guardChatPick(req: IncomingMessage, caller: Caller, mayPick: AskersMayPick, inBody = false): Promise<boolean> {
  const users = caller.origin === 'box' ? chatUsersOfHeader(req.headers[CHAT_USERS_HEADER]) : [];
  Reflect.deleteProperty(req.headers, CHAT_USERS_HEADER);
  const picked = inBody || req.headers[CHAT_MODEL_HEADER] !== undefined;
  if (users.length === 0 || !picked || (await allowed(caller, users, mayPick))) return true;
  Reflect.deleteProperty(req.headers, CHAT_MODEL_HEADER);
  log.info({ agent: caller.agent, people: users.length }, 'gateway: someone this chat answers may not use the gateway, so the model picked for the chat is not used');
  return false;
}

const namesChat = (chat: string | string[] | undefined): boolean => chat === undefined || parseId(chat) !== null;

export function workerPermission(req: IncomingMessage, caller: Caller, mayPick: AskersMayPick) {
  const scope = req.headers[WORKER_SCOPE_HEADER];
  Reflect.deleteProperty(req.headers, WORKER_SCOPE_HEADER);
  const chat = req.headers[CHAT_MCP_HEADER];
  const raw = req.headers[CHAT_USERS_HEADER];
  const users = chatUsersOfHeader(raw);
  return (kind: 'catalog' | 'route' = 'catalog') => {
    if (caller.origin !== 'box') return Promise.resolve(false);
    if (chat === undefined && raw === undefined) return Promise.resolve(scope === 'agent' || (scope === undefined && kind === 'route'));
    if (scope !== undefined || !namesChat(chat) || users.length === 0) return Promise.resolve(false);
    return allowed(caller, users, mayPick);
  };
}
