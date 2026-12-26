import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { CHAT_MCP_HEADER, COMPUTER_MCP_HEADER, EPHEMERAL_MCP_HEADER, TURN_STREAM_HEADER } from '@metro-labs/core/chat';
import { CODEX_COMPUTER } from '@metro-labs/core/chat-tools';
import { errMsg, log } from '@metro-labs/core/log';

const CALL_MS = 60_000;

export type CallTool = (name: string, args: Record<string, unknown>) => Promise<CallToolResult>;

async function closed(client: Client, transport: StreamableHTTPClientTransport): Promise<void> {
  try {
    await transport.terminateSession();
    await client.close();
  } catch (err) {
    log.debug({ err: errMsg(err) }, 'codex: a one-call metro session could not close');
  }
}

export function metroOnce(url: string, key: string, stream: string | null, timeoutMs = CALL_MS, ephemeral = false): CallTool {
  const headers = { authorization: `Bearer ${key}`, [CHAT_MCP_HEADER]: '1', [COMPUTER_MCP_HEADER]: CODEX_COMPUTER, ...(ephemeral ? { [EPHEMERAL_MCP_HEADER]: '1' } : {}), ...(stream === null ? {} : { [TURN_STREAM_HEADER]: stream }) };
  return async (name, args) => {
    const client = new Client({ name: 'metro-chat-codex', version: '0.1.0' });
    const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } });
    try {
      await client.connect(transport, { timeout: timeoutMs });
      return await client.request({ method: 'tools/call', params: { name, arguments: args } }, CallToolResultSchema, { timeout: timeoutMs });
    } finally {
      await closed(client, transport);
    }
  };
}
