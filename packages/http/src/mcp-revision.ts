export const MODERN_VERSION = '2026-07-28';
export const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';
export const CAPABILITIES_KEY = 'io.modelcontextprotocol/clientCapabilities';
export const CLIENT_INFO_KEY = 'io.modelcontextprotocol/clientInfo';
export const SERVER_INFO_KEY = 'io.modelcontextprotocol/serverInfo';
export const SKILLS_EXTENSION = 'io.modelcontextprotocol/skills';
export const NAMED_BY: ReadonlyMap<unknown, string> = new Map([['tools/call', 'name'], ['prompts/get', 'name'], ['resources/read', 'uri']]);

export interface ModernRequest {
  headers: Record<string, string>;
  params: Record<string, unknown>;
}

export function modernRequest(method: string, params: Record<string, unknown>, meta: Record<string, unknown>, client: { name: string; version: string }): ModernRequest {
  const name = params[NAMED_BY.get(method) ?? ''];
  return {
    headers: { 'mcp-protocol-version': MODERN_VERSION, 'mcp-method': method, ...(typeof name === 'string' ? { 'mcp-name': name } : {}) },
    params: { ...params, _meta: { ...meta, [VERSION_KEY]: MODERN_VERSION, [CLIENT_INFO_KEY]: client, [CAPABILITIES_KEY]: { extensions: { [SKILLS_EXTENSION]: {} } } } },
  };
}
