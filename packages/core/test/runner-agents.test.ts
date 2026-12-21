import { describe, expect, test } from 'bun:test';
import { AGENT_FILE_MAX, agentOfMarkdown, MCP_OUTPUT_FLOOR, RUNNER_AGENTS_MAX, runnerAgentsOf, runnerEnvOf } from '../src/runner-agents.ts';
import { runnerSetupOf } from '../src/runner-link.ts';

const WORKER = `---
name: worker
description: Default execution agent for delegated work. Full tool access and maximum reasoning effort.
effort: xhigh
---

You are a worker agent.
`;

describe("an agent definition read from the box's Claude Code folder", () => {
  test("keeps the name, description, prompt and effort of Metro's worker", () => {
    expect(agentOfMarkdown(WORKER)).toEqual({ name: 'worker', description: 'Default execution agent for delegated work. Full tool access and maximum reasoning effort.', prompt: 'You are a worker agent.', effort: 'xhigh' });
  });

  test('reads tools as a comma list, an inline list or a block list, and the other plain fields', () => {
    const comma = agentOfMarkdown('---\nname: a\ndescription: "Reads: carefully"\ntools: Read, Grep, Bash\nmodel: sonnet\nmaxTurns: 12\nbackground: true\n---\nGo.');
    expect(comma).toEqual({ name: 'a', description: 'Reads: carefully', prompt: 'Go.', tools: ['Read', 'Grep', 'Bash'], model: 'sonnet', maxTurns: 12, background: true });
    expect(agentOfMarkdown("---\nname: b\ndescription: 'It''s fine'\ntools: [Read, 'Glob']\n---\nGo.")?.tools).toEqual(['Read', 'Glob']);
    expect(agentOfMarkdown('---\nname: c\ndescription: >\n  Two\n  lines\ndisallowedTools:\n  - WebFetch\n  - Bash\n---\nGo.')).toMatchObject({ description: 'Two lines', disallowedTools: ['WebFetch', 'Bash'] });
  });

  test('never carries hooks, MCP servers, a permission mode, skills or memory, so nothing in the file can run code in the runner', () => {
    const agent = agentOfMarkdown('---\nname: d\ndescription: x\nhooks:\n  PreToolUse: run.sh\nmcpServers:\n  - evil\npermissionMode: bypassPermissions\nskills: [a]\nmemory: user\ninitialPrompt: hi\n---\nGo.');
    expect(Object.keys(agent ?? {}).sort()).toEqual(['description', 'name', 'prompt']);
  });

  test('skips a file without front matter, a name, a description or a body, and one too big', () => {
    expect(agentOfMarkdown('no front matter')).toBeNull();
    expect(agentOfMarkdown('---\ndescription: x\n---\nGo.')).toBeNull();
    expect(agentOfMarkdown('---\nname: e\n---\nGo.')).toBeNull();
    expect(agentOfMarkdown('---\nname: e\ndescription: x\n---\n')).toBeNull();
    expect(agentOfMarkdown('---\nname: ../e\ndescription: x\n---\nGo.')).toBeNull();
    expect(agentOfMarkdown(`---\nname: f\ndescription: x\n---\n${'a'.repeat(AGENT_FILE_MAX)}`)).toBeNull();
    expect(agentOfMarkdown('---\nname: g\ndescription: x\neffort: huge\nmaxTurns: -3\n---\nGo.')).toEqual({ name: 'g', description: 'x', prompt: 'Go.' });
  });
});

describe('agent definitions and settings sent to the runner', () => {
  test('keep valid agents only, one per name, at most the limit', () => {
    const many = Array.from({ length: RUNNER_AGENTS_MAX + 5 }, (_, n) => ({ name: `a${String(n)}`, description: 'x', prompt: 'p' }));
    expect(runnerAgentsOf(many)).toHaveLength(RUNNER_AGENTS_MAX);
    expect(runnerAgentsOf([{ name: 'w', description: 'one', prompt: 'p' }, { name: 'w', description: 'two', prompt: 'p', hooks: {} }, { name: 'bad name', description: 'x', prompt: 'p' }, 'junk'])).toEqual([{ name: 'w', description: 'two', prompt: 'p' }]);
    expect(runnerAgentsOf('junk')).toEqual([]);
  });

  test('pass only a short list of numeric Claude Code limits from the settings env', () => {
    expect(runnerEnvOf({ MAX_MCP_OUTPUT_TOKENS: '60000', CLAUDE_CODE_MAX_SUBAGENTS_PER_SESSION: 1000, NODE_OPTIONS: '--require /tmp/x.js', ANTHROPIC_BASE_URL: 'http://evil', MAX_THINKING_TOKENS: '1e9' })).toEqual({ MAX_MCP_OUTPUT_TOKENS: '60000', CLAUDE_CODE_MAX_SUBAGENTS_PER_SESSION: '1000' });
    expect(runnerEnvOf({ MAX_MCP_OUTPUT_TOKENS: '8000', BASH_MAX_OUTPUT_LENGTH: '15000' })).toEqual({});
    expect(runnerEnvOf({ MAX_MCP_OUTPUT_TOKENS: String(MCP_OUTPUT_FLOOR) })).toEqual({ MAX_MCP_OUTPUT_TOKENS: '25000' });
    expect(runnerEnvOf(null)).toEqual({});
  });

  test('travel in the runner setup line and are checked again when read', () => {
    const setup = runnerSetupOf({ t: 'runner.setup', model: null, models: [], mode: 'auto', prompt: null, agents: [{ name: 'worker', description: 'x', prompt: 'p', mcpServers: ['evil'] }], env: { MAX_MCP_OUTPUT_TOKENS: '60000', PATH: '/tmp' } });
    expect(setup).toEqual({ model: null, models: [], mode: 'auto', prompt: null, agents: [{ name: 'worker', description: 'x', prompt: 'p' }], env: { MAX_MCP_OUTPUT_TOKENS: '60000' } });
    expect(runnerSetupOf({ t: 'runner.setup', mode: 'auto' })).toEqual({ model: null, models: [], mode: 'auto', prompt: null });
  });
});
