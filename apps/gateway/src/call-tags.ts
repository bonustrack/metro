import type { IncomingMessage, ServerResponse } from 'node:http';
import { CALL_ID_HEADER, PARENT_ID_HEADER, WORKER_ID_HEADER } from '@metro-labs/core/call-ids';
import { CHAT_MCP_HEADER, WORKER_ID_RE } from '@metro-labs/core/chat';
import { newId, parseId } from '@metro-labs/core/ids';
import { headerText } from '@metro-labs/http/api-http';
import { NO_TAGS, type CallTags } from '@metro-labs/connectors/db/model-calls';
import type { Caller } from './callers.js';

const workerId = (raw: string): string | null => (WORKER_ID_RE.test(raw) ? raw : null);

export function callTags(req: IncomingMessage, caller: Caller): CallTags {
  const chat = caller.origin === 'box' ? parseId(headerText(req, CHAT_MCP_HEADER)) : null;
  Reflect.deleteProperty(req.headers, CHAT_MCP_HEADER);
  if (caller.origin === 'box' && chat === null) return NO_TAGS;
  return { chat, worker: workerId(headerText(req, WORKER_ID_HEADER)), parent: workerId(headerText(req, PARENT_ID_HEADER)) };
}

export function callIds(res: ServerResponse, caller: Caller, tags: CallTags, recorded: boolean): () => string {
  if (!recorded || caller.origin !== 'box' || tags.chat !== null) return newId;
  let id = newId();
  res.setHeader(CALL_ID_HEADER, id);
  return () => {
    const used = id;
    id = newId();
    if (!res.headersSent) res.setHeader(CALL_ID_HEADER, id);
    return used;
  };
}
