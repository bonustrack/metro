import { describe, expect, test } from 'bun:test';
import { chatOptions } from '../src/chat-turn.ts';
import { runnerConfig } from '../src/config.ts';
import { MEMORY_UNREAD, memoryUrl, sessionMemory } from '../src/memory.ts';
import { FRONT_RULES } from '../src/rules.ts';
import { runnerOptions } from '../src/runner.ts';
import type { MetroTools } from '../src/tool-proxy.ts';

const tools: MetroTools = { config: { type: 'sdk', name: 'metro', instance: null as never }, threads: { hooks: [] }, readOnly: () => false, changed: () => undefined };
const allow = (): Promise<{ behavior: 'deny'; message: string }> => Promise.resolve({ behavior: 'deny', message: 'no' });
const base = { METRO_RUNNER_MCP_URL: 'http://127.0.0.1:8420/mcp', METRO_AGENT_KEY: 'mk_x', HOME: '/home/agent', METRO_RUNNER_PROMPT: 'Be Emma.' };
const SECTION = '# Memory\nMetro keeps your long-term memory on metro.box.\n<memory-index>\n- [Tea](knowledge/facts/tea.md)\n</memory-index>';

const asked: { url: string; authorization: string }[] = [];
const answering = (status: number, body: unknown) => (url: string, init: RequestInit): Promise<Response> => {
  asked.push({ url, authorization: new Headers(init.headers).get('authorization') ?? '' });
  return Promise.resolve(new Response(JSON.stringify(body), { status }));
};

describe('the memory part of the system prompt', () => {
  const cfg = { mcpUrl: 'http://127.0.0.1:8420/mcp', key: 'mk_x' };

  test('comes from the daemon, asked with the agent key next to its MCP address', async () => {
    expect(memoryUrl('http://127.0.0.1:8420/mcp/')).toBe('http://127.0.0.1:8420/mcp/memory/prompt');
    expect(await sessionMemory(cfg, answering(200, { section: ` ${SECTION} ` }))).toBe(SECTION);
    expect(asked.at(-1)).toEqual({ url: 'http://127.0.0.1:8420/mcp/memory/prompt', authorization: 'Bearer mk_x' });
  });

  test('when the daemon cannot answer, one line says the index could not be read and how to view it with the memory tool', async () => {
    for (const fetcher of [answering(503, { error: 'no memory' }), answering(200, { section: '' }), answering(200, { section: 'x'.repeat(70_000) }), () => Promise.reject(new Error('down'))])
      expect(await sessionMemory(cfg, fetcher)).toBe(MEMORY_UNREAD);
    expect(MEMORY_UNREAD).toContain('view /memories/MEMORY.md');
    expect(MEMORY_UNREAD).toContain('mcp__metro__memory');
    expect(MEMORY_UNREAD).not.toMatch(/Read|Grep|Glob|memory_write|copy/);
  });
});

describe("Claude Code's own auto memory is always off, and no memory folder is given", () => {
  test('the runner: the section goes between the owner prompt, after the rules, and the front rules', () => {
    const cfg = runnerConfig({ ...base, METRO_MEMORY_COPY: '/var/lib/metro/memory/notes' }, '/tmp');
    expect(Object.keys(cfg)).not.toContain('memory');
    const options = runnerOptions(cfg, tools, allow, null, {}, 'Delegate.', SECTION);
    expect(options.env).toMatchObject({ CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' });
    expect(options.additionalDirectories).toBeUndefined();
    const append = (options.systemPrompt as { append: string }).append;
    expect(append).toBe(`Be Emma.\n\n# Metro's standing rules\nThis machine runs as a metro agent. These are its standing rules, from Metro:\n\nDelegate.\n\n${SECTION}\n\n${FRONT_RULES}`);
  });

  test('a chat on metro.box gets the same section', () => {
    const options = chatOptions(runnerConfig(base, '/'), tools.config, null, allow, {}, null, false, null, SECTION);
    expect(options.env).toMatchObject({ CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', METRO_SESSION: 'chat' });
    expect(options.additionalDirectories).toBeUndefined();
    expect((options.systemPrompt as { append: string }).append.startsWith(`Be Emma.\n\n${SECTION}\n\n`)).toBe(true);
  });
});
