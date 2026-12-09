import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { CHAT_MCP_HEADER } from '@metro-labs/core/chat';
import { newId } from '@metro-labs/core/ids';
import { errMsg, log } from '@metro-labs/core/log';
import { SKILL_BY_META, SKILL_TOOL } from '@metro-labs/core/skill-use';
import type { CallLine } from './chat-askers.js';
import { TOOL_USE_META } from './skill-threads.js';

const LOAD_MS = 30_000;

export type SkillLoader = (name: string, args: string, call?: string) => Promise<string | null>;

export function personLoader(load: SkillLoader, message: string | null, note: (line: CallLine) => void): SkillLoader {
  return (name, args) => {
    if (message === null) return load(name, args);
    const call = `metro_skill_${newId()}`;
    note({ t: 'call', id: call, of: [message] });
    return load(name, args, call);
  };
}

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
  return async (name, args, call) => {
    const client = new Client({ name: 'metro-chat-skill', version: '0.1.0' });
    const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${key}`, [CHAT_MCP_HEADER]: '1' } } });
    try {
      await client.connect(transport, { timeout: timeoutMs });
      const params = { name: SKILL_TOOL, arguments: args === '' ? { name } : { name, arguments: args }, _meta: { [SKILL_BY_META]: 'person', ...(call === undefined ? {} : { [TOOL_USE_META]: call }) } };
      const text = textOf(await client.request({ method: 'tools/call', params }, CallToolResultSchema, { timeout: timeoutMs }));
      return text === '' ? null : text;
    } catch (err) {
      log.warn({ err: errMsg(err) }, 'chat: a skill could not be loaded for a message starting with /, so the message is read as text');
      return null;
    } finally {
      await closed(client, transport);
    }
  };
}
