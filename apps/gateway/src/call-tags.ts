import type { IncomingMessage } from 'node:http';
import { CHAT_MCP_HEADER, WORKER_ID_RE } from '@metro-labs/core/chat';
import { parseId } from '@metro-labs/core/ids';
import type { CallTags } from '@metro-labs/connectors/db/model-calls';
import type { Caller } from './callers.js';

const WORKER_HEADER = 'x-claude-code-agent-id';
const PARENT_HEADER = 'x-claude-code-parent-agent-id';

function header(req: IncomingMessage, name: string): string {
  const raw = req.headers[name];
  return (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? '';
}

const workerId = (raw: string): string | null => (WORKER_ID_RE.test(raw) ? raw : null);

export function callTags(req: IncomingMessage, caller: Caller): CallTags {
  const chat = caller.origin === 'box' ? parseId(header(req, CHAT_MCP_HEADER)) : null;
  Reflect.deleteProperty(req.headers, CHAT_MCP_HEADER);
  return { chat, worker: workerId(header(req, WORKER_HEADER)), parent: workerId(header(req, PARENT_HEADER)) };
}
