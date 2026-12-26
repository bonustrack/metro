import { CHAT_MCP_HEADER, COMPUTER_MCP_HEADER, EPHEMERAL_MCP_HEADER, TURN_STREAM_HEADER } from '@metro-labs/core/chat';
import { errMsg, log } from '@metro-labs/core/log';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { RunnerConfig } from './config.js';
import type { WorkerSearch } from './worker-search.js';
import { MetroLink } from './link.js';
import { metroTools, type MetroTools } from './tool-proxy.js';

const chatClient = (stream: string | undefined, computer: string | null, ephemeral = false): { name: string; headers: Record<string, string> } => ({
  name: 'metro-chat',
  headers: {
    [CHAT_MCP_HEADER]: '1',
    ...(ephemeral ? { [EPHEMERAL_MCP_HEADER]: '1' } : {}),
    ...(stream === undefined ? {} : { [TURN_STREAM_HEADER]: stream }),
    ...(computer === null ? {} : { [COMPUTER_MCP_HEADER]: computer }),
  },
});

export interface ChatMetro {
  tools: MetroTools;
  call(name: string, args: Record<string, unknown>): Promise<CallToolResult>;
  close(): void;
}

const CALL_MS = 60_000;

export type OpenMetro = (cfg: RunnerConfig, stream?: string, search?: WorkerSearch, ephemeral?: boolean) => Promise<ChatMetro>;

export const chatMetro: OpenMetro = async (cfg, stream, search, ephemeral) => {
  let tools: MetroTools | null = null;
  const link = await MetroLink.open(cfg.mcpUrl, cfg.key, {
    channel: () => undefined,
    model: () => undefined,
    toolsChanged: () => { tools?.changed(); },
    lost: (reason) => { log.warn({ reason }, 'chat: the metro link stopped trying to reconnect'); },
  }, chatClient(stream, cfg.computer, ephemeral));
  tools = metroTools(link, search);
  let closed = false;
  return {
    tools,
    call: (name, args) => link.callTool({ name, arguments: args }, AbortSignal.timeout(CALL_MS)),
    close: () => {
      if (closed) return;
      closed = true;
      link.close().catch((err: unknown) => { log.debug({ err: errMsg(err) }, 'chat: closing the metro link failed'); });
    },
  };
};
