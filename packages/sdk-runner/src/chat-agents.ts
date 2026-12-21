import type { AgentDefinition } from '@anthropic-ai/claude-agent-sdk';
import type { RunnerAgent } from '@metro-labs/core/runner-agents';
import { METRO_SERVER } from './tool-proxy.js';

const COMPUTER_OF: Readonly<Record<string, readonly string[]>> = {
  Bash: ['bash', 'bash_output', 'bash_kill'],
  Read: ['read_file'],
  Write: ['write_file'],
  Edit: ['edit_file'],
  MultiEdit: ['edit_file'],
  Glob: ['glob'],
  Grep: ['grep'],
  WebFetch: ['web_fetch'],
};

export const onComputer = (tools: readonly string[]): string[] =>
  [...new Set(tools.flatMap((tool) => [tool, ...(COMPUTER_OF[tool] ?? []).map((name) => `mcp__${METRO_SERVER}__${name}`)]))];

export function agentDefinitions(agents: readonly RunnerAgent[], computer: boolean): Record<string, AgentDefinition> {
  const mapped = (tools: string[] | undefined): string[] | undefined => (tools === undefined || !computer ? tools : onComputer(tools));
  return Object.fromEntries(agents.map(({ name, tools, disallowedTools, ...rest }) => {
    const allowed = mapped(tools);
    const denied = mapped(disallowedTools);
    return [name, { ...rest, ...(allowed === undefined ? {} : { tools: allowed }), ...(denied === undefined ? {} : { disallowedTools: denied }) }];
  }));
}
