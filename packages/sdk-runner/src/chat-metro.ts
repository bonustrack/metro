import { CHAT_MCP_HEADER } from '@metro-labs/core/chat';
import { errMsg, log } from '@metro-labs/core/log';
import type { RunnerConfig } from './config.js';
import { MetroLink } from './link.js';
import { metroTools, type MetroTools } from './tool-proxy.js';

const CHAT_CLIENT = { name: 'metro-chat', headers: { [CHAT_MCP_HEADER]: '1' } };

export interface ChatMetro {
  tools: MetroTools;
  close(): void;
}

export type OpenMetro = (cfg: RunnerConfig) => Promise<ChatMetro>;

export const chatMetro: OpenMetro = async (cfg) => {
  let tools: MetroTools | null = null;
  const link = await MetroLink.open(cfg.mcpUrl, cfg.key, {
    channel: () => undefined,
    model: () => undefined,
    toolsChanged: () => { tools?.changed(); },
    lost: (reason) => { log.warn({ reason }, 'chat: the metro link stopped trying to reconnect'); },
  }, CHAT_CLIENT);
  tools = metroTools(link);
  let closed = false;
  return {
    tools,
    close: () => {
      if (closed) return;
      closed = true;
      link.close().catch((err: unknown) => { log.debug({ err: errMsg(err) }, 'chat: closing the metro link failed'); });
    },
  };
};
