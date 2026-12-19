import type { IncomingMessage } from 'node:http';
import { CHAT_MODEL_HEADER, CHAT_USERS_HEADER } from '@metro-labs/core/chat';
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
