import type { HookCallback, HookCallbackMatcher, HookJSONOutput, Options } from '@anthropic-ai/claude-agent-sdk';
import { putNewest } from '@metro-labs/core/bounded';
import { isRecord } from '@metro-labs/core/is-record';

export const PEER_TOOLS_OFF: readonly string[] = ['ListAgents'];

export const PEERS_REFUSED: Pick<Options, 'settings'> = { settings: { crossSessionInbound: 'refuse' } };

const WORKER_ID_RE = /^a[0-9a-f]{16}$/;
const PARENT = 'main';
const NAMES_MAX = 2_000;

const REFUSED = 'Metro lets this session write only to its own workers, never to another session. If this is one of your workers, use its agent id. In a metro.box chat, session_send writes to another chat of the same project.';

const refused: HookJSONOutput = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: REFUSED } };

export function ownWorkersOnly(): HookCallbackMatcher {
  const names = new Map<string, true>();
  const own = (to: unknown): boolean => typeof to === 'string' && (to === PARENT || WORKER_ID_RE.test(to) || names.has(to));
  const check: HookCallback = (input) => {
    if (input.hook_event_name !== 'PreToolUse' || !isRecord(input.tool_input)) return Promise.resolve({});
    if (input.tool_name === 'SendMessage') return Promise.resolve(own(input.tool_input.to) ? {} : refused);
    if (typeof input.tool_input.name === 'string') putNewest(names, input.tool_input.name, true, NAMES_MAX);
    return Promise.resolve({});
  };
  return { matcher: 'Agent|Task|SendMessage', hooks: [check] };
}
