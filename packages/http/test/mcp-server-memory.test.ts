import { describe, expect, test } from 'bun:test';
import { FORWARD_META, MEMORY_TOOL } from '../src/mcp-server-protocol.ts';
import { MEMORY_COMMANDS, memoryTool } from '../src/mcp-server-tools.ts';

describe('the memory tool', () => {
  test("has Anthropic's commands plus search, a fixed description under Claude Code's 2,048 cut, and the forward mark", () => {
    const tool = memoryTool();
    expect(tool.name).toBe(MEMORY_TOOL);
    expect([...MEMORY_COMMANDS]).toEqual(['view', 'create', 'str_replace', 'insert', 'delete', 'rename', 'search']);
    expect(tool.description.length).toBeLessThan(2048);
    expect(tool.description).toBe(memoryTool().description);
    expect(tool.description).not.toMatch(/\{\{|\$\{/);
    expect(tool.annotations).toEqual({ title: 'Memory', readOnlyHint: false, destructiveHint: false, openWorldHint: false });
    expect(tool._meta).toEqual({ 'anthropic/alwaysLoad': true, 'anthropic/maxResultSizeChars': 60_000, [FORWARD_META]: true });
    expect(FORWARD_META).toBe('box.metro/forward');
    expect(tool.inputSchema.required).toEqual(['command']);
    expect(Object.keys(tool.inputSchema.properties as Record<string, unknown>)).toEqual(['command', 'path', 'view_range', 'file_text', 'old_str', 'new_str', 'insert_line', 'insert_text', 'old_path', 'new_path', 'query', 'max_results', 'revision', 'approval']);
  });
});
