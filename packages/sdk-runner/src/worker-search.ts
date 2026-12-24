import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import { CHAT_MCP_HEADER } from '@metro-labs/core/chat';
import { isRecord } from '@metro-labs/core/is-record';
import { WORKER_MODELS_PATH } from '@metro-labs/core/worker-choice';
import type { RunnerConfig } from './config.js';

const UNAVAILABLE = 'Metro cannot check worker models right now. Try again later or use the default worker.';
const TIMEOUT_MS = 20_000;
const ACCESS_MS = 2_000;

export const workerTool: Tool = {
  name: 'worker_models',
  description: 'Find worker models available now. With no query, get the top available model of each family and the first page. Search by provider, family, name or id. Use next as offset for another page. Start Agent with subagent_type metro-model, no model field and first prompt line "Metro model: <choice>" copied exactly, then the task. Never use an unavailable choice.',
  inputSchema: { type: 'object', properties: { query: { type: 'string', maxLength: 300 }, offset: { type: 'integer', minimum: 0 } }, additionalProperties: false },
  annotations: { readOnlyHint: true },
};

export class WorkerSearch {
  constructor(private readonly cfg: RunnerConfig, private readonly chat: string | null = null) {}

  private async request(input: Record<string, unknown>, ms = TIMEOUT_MS): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = { 'content-type': 'application/json', 'x-metro-key': this.cfg.key };
    if (this.chat !== null) headers[CHAT_MCP_HEADER] = this.chat;
    try {
      const url = new URL(`/gateway${WORKER_MODELS_PATH}`, this.cfg.mcpUrl);
      const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(input), signal: AbortSignal.timeout(ms), redirect: 'error' });
      const data: unknown = await response.json();
      if (isRecord(data) && response.ok) return data;
      if (isRecord(data) && isRecord(data.error) && typeof data.error.message === 'string' && [400, 403].includes(response.status)) return { failure: data.error.message };
    } catch {
      return { failure: UNAVAILABLE };
    }
    return { failure: UNAVAILABLE };
  }

  async access(): Promise<boolean> {
    return (await this.request({ access: true }, ACCESS_MS)).allowed === true;
  }

  async check(choice: string): Promise<string | null> {
    const result = await this.request({ check: choice });
    if (result.choice === choice) return null;
    return typeof result.failure === 'string' ? result.failure : UNAVAILABLE;
  }

  async call(args: Record<string, unknown> = {}): Promise<CallToolResult> {
    const result = await this.request({ query: args.query, offset: args.offset });
    if (typeof result.failure === 'string') return { isError: true, content: [{ type: 'text', text: result.failure }] };
    return { content: [{ type: 'text', text: JSON.stringify(result) }] };
  }
}
