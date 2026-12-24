import { createHash } from 'node:crypto';
import type { AgentDefinition, HookCallback, HookJSONOutput, Options, Query } from '@anthropic-ai/claude-agent-sdk';
import { isRecord } from '@metro-labs/core/is-record';
import { WORKER_PROMPT } from '@metro-labs/core/runner-agents';

const ROUTE_MAX = 32;
const MODEL_RE = /^(?:claude-|(?:bedrock|codex|openrouter|routeway):)[a-zA-Z0-9][a-zA-Z0-9._:/+-]*$/;

export const WORKER_CLAUDE_MODELS: readonly string[] = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5-20251001', 'claude-fable-5-1'];

const routeIds = (models: readonly string[]): string[] => [...new Set(models.slice(0, ROUTE_MAX))];

export const allowedOnly = (model: string | null, routeModels: readonly string[] = []): Parameters<Query['applyFlagSettings']>[0] =>
  model === null ? { availableModels: null, enforceAvailableModels: null } : { availableModels: [...new Set([model, ...routeIds(routeModels), ...WORKER_CLAUDE_MODELS])], enforceAvailableModels: true };

function nameOf(model: string): string {
  const slug = model.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 49);
  const suffix = createHash('sha256').update(model).digest('hex').slice(0, 8);
  return `metro-${slug}-${suffix}`;
}

function definitions(main: string, routeModels: readonly string[]): Map<string, AgentDefinition> {
  const agents = new Map<string, AgentDefinition>();
  for (const model of routeIds(routeModels)) {
    if (model === main || model.length > 200 || !MODEL_RE.test(model)) continue;
    const label = model.startsWith('claude-') ? `anthropic:${model}` : model;
    agents.set(nameOf(model), { description: `Worker on ${label}`, model, prompt: WORKER_PROMPT, effort: 'xhigh' });
  }
  return agents;
}

const denied = (reason: string): HookJSONOutput => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });

export class WorkerModels {
  private readonly enabled = new Set<string>();

  register(options: Options, routeModels: readonly string[]): Options {
    if (options.model === undefined) return options;
    const agents = definitions(options.model, routeModels);
    if (agents.size === 0) return options;
    const check: HookCallback = (input) => {
      if (input.hook_event_name !== 'PreToolUse' || !isRecord(input.tool_input)) return Promise.resolve({});
      const { subagent_type: type, model } = input.tool_input;
      const asked = typeof type === 'string' ? agents.get(type)?.model : undefined;
      if (asked === undefined) return Promise.resolve({});
      if (model !== undefined) return Promise.resolve(denied('This worker type already selects a model. Start it without the model field.'));
      if (!this.enabled.has(asked)) return Promise.resolve(denied(`Metro cannot select ${asked} on the current route. Use another listed worker or the default worker.`));
      return Promise.resolve({});
    };
    const pre = [...(options.hooks?.PreToolUse ?? []), { matcher: 'Agent|Task', hooks: [check] }];
    return { ...options, agents: { ...options.agents, ...Object.fromEntries(agents) }, hooks: { ...options.hooks, PreToolUse: pre } };
  }

  async apply(session: Pick<Query, 'applyFlagSettings'>, model: string | null, routeModels: readonly string[]): Promise<void> {
    this.enabled.clear();
    await session.applyFlagSettings(allowedOnly(model, routeModels));
    if (model !== null) for (const id of routeIds(routeModels)) if (id !== model) this.enabled.add(id);
  }
}
