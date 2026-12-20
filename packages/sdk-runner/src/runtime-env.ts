import { chatModelFromText, chatModelText, isChatEffort, type ChatEffort, type ChatModel } from '@metro-labs/core/chat';
import type { RunnerSetup } from '@metro-labs/core/runner-link';

export const PICK_VAR = 'METRO_RUNNER_PICK';
export const EFFORT_VAR = 'METRO_RUNNER_EFFORT';
export const RUNTIME_VARS: readonly string[] = [PICK_VAR, EFFORT_VAR];

export function runtimeEnv(setup: RunnerSetup): NodeJS.ProcessEnv {
  const { runtime } = setup;
  if (runtime === undefined) return {};
  return { [PICK_VAR]: chatModelText(runtime.pick), ...(runtime.effort === undefined ? {} : { [EFFORT_VAR]: runtime.effort }) };
}

export const pickOf = (env: NodeJS.ProcessEnv): ChatModel | null => chatModelFromText(env[PICK_VAR]?.trim() ?? '');

export function effortOf(env: NodeJS.ProcessEnv): ChatEffort | null {
  const effort = env[EFFORT_VAR];
  return isChatEffort(effort) ? effort : null;
}
