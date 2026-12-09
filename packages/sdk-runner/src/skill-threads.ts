import type { HookCallback, HookCallbackMatcher } from '@anthropic-ai/claude-agent-sdk';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { isRecord } from '@metro-labs/core/is-record';
import { SKILL_THREAD_META, SKILL_TOOL, type SkillThread } from '@metro-labs/core/skill-use';

export const TOOL_USE_META = 'claudecode/toolUseId';
const KEPT_MAX = 256;

type CallParams = CallToolRequest['params'];

export class SkillThreads {
  private readonly threads = new Map<string, SkillThread>();
  private readonly prefix: string;
  readonly matcher: HookCallbackMatcher;

  constructor(server: string, private readonly threaded: (tool: string) => boolean = (tool) => tool === SKILL_TOOL) {
    this.prefix = `mcp__${server}__`;
    this.matcher = { matcher: `${this.prefix}.*`, hooks: [this.hook] };
  }

  private readonly hook: HookCallback = (input) => {
    if (input.hook_event_name === 'PreToolUse' && input.tool_name.startsWith(this.prefix) && this.threaded(input.tool_name.slice(this.prefix.length))) this.note(input.tool_use_id, input.agent_id === undefined ? 'main' : 'worker');
    return Promise.resolve({});
  };

  private note(toolUse: string, thread: SkillThread): void {
    this.threads.delete(toolUse);
    this.threads.set(toolUse, thread);
    while (this.threads.size > KEPT_MAX) this.threads.delete(this.threads.keys().next().value ?? toolUse);
  }

  marked(params: CallParams): CallParams {
    if (!this.threaded(params.name) || !isRecord(params._meta)) return params;
    const toolUse = params._meta[TOOL_USE_META];
    const thread = typeof toolUse === 'string' ? this.threads.get(toolUse) : undefined;
    if (thread === undefined || typeof toolUse !== 'string') return params;
    this.threads.delete(toolUse);
    return { ...params, _meta: { ...params._meta, [SKILL_THREAD_META]: thread } };
  }
}
