import { CHAT_MCP_HEADER, CHAT_USERS_HEADER } from '@metro-labs/core/chat';
import { WORKER_ID_HEADER } from '@metro-labs/core/call-ids';

export interface WorkerSide {
  parentOf: (worker: string) => string | null;
  askersOf: (worker: string) => string[];
}

export function workerHeaders(id: string, side: WorkerSide | undefined): Record<string, string> | null {
  const chat = side?.parentOf(id) ?? null;
  const users = side?.askersOf(id) ?? [];
  return chat === null ? null : { [CHAT_MCP_HEADER]: chat, [WORKER_ID_HEADER]: id, ...(users.length === 0 ? {} : { [CHAT_USERS_HEADER]: users.join(',') }) };
}
