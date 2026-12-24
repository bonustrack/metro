import type { HookCallbackMatcher, McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolRequest, type CallToolResult, type ListToolsResult } from '@modelcontextprotocol/sdk/types.js';
import { FORWARD_META, SKILL_TOOL } from '@metro-labs/core/skill-use';
import { workerTool, type WorkerSearch } from './worker-search.js';
import { SkillThreads } from './skill-threads.js';

export const METRO_SERVER = 'metro';

interface ToolSource {
  readonly instructions: string | undefined;
  listTools(): Promise<ListToolsResult>;
  callTool(params: CallToolRequest['params'], signal: AbortSignal): Promise<CallToolResult>;
}

export interface MetroTools {
  config: McpSdkServerConfigWithInstance;
  threads: HookCallbackMatcher;
  readOnly(tool: string): boolean;
  changed(): void;
}

export function metroTools(source: ToolSource, search?: WorkerSearch): MetroTools {
  const instructions = source.instructions;
  const reads = new Set<string>();
  const forwarded = new Set<string>();
  const threads = new SkillThreads(METRO_SERVER, (tool) => tool === SKILL_TOOL || forwarded.has(tool));
  const server = new McpServer(
    { name: METRO_SERVER, version: '0.1.0' },
    { capabilities: { tools: { listChanged: true } }, ...(instructions === undefined ? {} : { instructions }) },
  );
  server.server.setRequestHandler(ListToolsRequestSchema, async () => {
    const original = await source.listTools();
    const listed = search === undefined ? original : { ...original, tools: [...original.tools.filter((tool) => tool.name !== workerTool.name), workerTool] };
    reads.clear();
    forwarded.clear();
    for (const tool of listed.tools) {
      if (tool.annotations?.readOnlyHint === true) reads.add(tool.name);
      if (tool._meta?.[FORWARD_META] === true) forwarded.add(tool.name);
    }
    return listed;
  });
  server.server.setRequestHandler(CallToolRequestSchema, (request, extra) => {
    if (search !== undefined && request.params.name === workerTool.name) return search.call(request.params.arguments);
    return source.callTool(threads.marked(request.params), extra.signal);
  });
  return {
    config: { type: 'sdk', name: METRO_SERVER, instance: server },
    threads: threads.matcher,
    readOnly: (tool) => reads.has(tool),
    changed: () => {
      server.sendToolListChanged();
    },
  };
}
