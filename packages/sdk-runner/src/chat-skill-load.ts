import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { CHAT_MCP_HEADER } from '@metro-labs/core/chat';
import { errMsg, log } from '@metro-labs/core/log';
import { SKILL_BY_META, SKILL_TOOL } from '@metro-labs/core/skill-use';

const LOAD_MS = 30_000;

export type SkillLoader = (name: string, args: string) => Promise<string | null>;

const textOf = (result: CallToolResult): string =>
  result.isError === true ? '' : result.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n\n');

async function closed(client: Client, transport: StreamableHTTPClientTransport): Promise<void> {
  try {
    await transport.terminateSession();
    await client.close();
  } catch (err) {
    log.debug({ err: errMsg(err) }, 'chat: the skill loader could not close its metro session');
  }
}

export function skillLoader(url: string, key: string, timeoutMs = LOAD_MS): SkillLoader {
  return async (name, args) => {
    const client = new Client({ name: 'metro-chat-skill', version: '0.1.0' });
    const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${key}`, [CHAT_MCP_HEADER]: '1' } } });
    try {
      await client.connect(transport, { timeout: timeoutMs });
      const params = { name: SKILL_TOOL, arguments: args === '' ? { name } : { name, arguments: args }, _meta: { [SKILL_BY_META]: 'person' } };
      const text = textOf(await client.request({ method: 'tools/call', params }, CallToolResultSchema, { timeout: timeoutMs }));
      return text === '' ? null : text;
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'chat: an organization skill could not be loaded for a message starting with /, so the message is read as text');
      return null;
    } finally {
      await closed(client, transport);
    }
  };
}
