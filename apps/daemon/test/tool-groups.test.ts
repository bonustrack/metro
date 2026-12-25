import { describe, expect, test } from 'bun:test';
import { toolList } from '../src/mcp/tool-dispatch.ts';
import { channelToolsOf, declaredGroup, toolGroupOf, UNGATED } from '../src/mcp/tool-catalog.ts';
import { stationByName } from '../src/stations/registry.ts';

const READ_TOOLS = ['get_profile', 'group_info', 'list_accounts', 'list_channels', 'list_members', 'read', 'tool_search'];

describe('tool groups', () => {
  test('every listed tool declares its group next to its definition', () => {
    const missing = toolList().tools.filter((t) => declaredGroup(t.name) === undefined).map((t) => t.name);
    expect(missing).toEqual([]);
  });

  test('the read group is exactly the tools that change nothing', () => {
    const read = toolList().tools.filter((t) => declaredGroup(t.name) === 'read').map((t) => t.name).sort();
    expect(read).toEqual(READ_TOOLS);
  });

  test("the box's old memory tools are gone: none is listed or declared", () => {
    for (const name of ['memory_write', 'memory_edit', 'memory_delete', 'memory_move']) {
      expect(declaredGroup(name)).toBeUndefined();
      expect(toolList().tools.some((t) => t.name === name)).toBe(false);
    }
  });

  test('the skill tools mcp.metro.box serves are read tools with no channel rule, declared before the server lists them', () => {
    for (const name of ['skill', 'skill_file']) {
      expect(declaredGroup(name)).toBe('read');
      expect(UNGATED.has(name)).toBe(true);
    }
  });

  test('the computer tools declare their groups, take no channel rule, and are listed only for a session that asked for them', () => {
    const computer = { bash: 'write', bash_output: 'read', bash_kill: 'write', read_file: 'read', write_file: 'write', edit_file: 'write', glob: 'read', grep: 'read' };
    for (const [name, group] of Object.entries(computer)) {
      expect(declaredGroup(name)).toBe(group);
      expect(UNGATED.has(name)).toBe(true);
      expect(toolList().tools.some((t) => t.name === name)).toBe(false);
      expect(toolList(true).tools.some((t) => t.name === name)).toBe(false);
      expect(toolList(false, 'base').tools.some((t) => t.name === name)).toBe(true);
    }
    expect(declaredGroup('apply_patch')).toBe('write');
    expect(UNGATED.has('apply_patch')).toBe(true);
    expect(toolList(false, 'base').tools.some((t) => t.name === 'apply_patch')).toBe(false);
    expect(toolList(false, 'codex').tools.some((t) => t.name === 'apply_patch')).toBe(true);
  });

  test('an unknown tool counts as write', () => {
    expect(toolGroupOf('a_tool_nobody_declared')).toBe('write');
  });

  test('the tool list publishes MCP annotations', () => {
    const byName = new Map(toolList().tools.map((t) => [t.name, t.annotations]));
    expect(byName.get('read')).toEqual({ readOnlyHint: true });
    expect(byName.get('send')).toEqual({ readOnlyHint: false, destructiveHint: false });
    for (const name of ['delete', 'remove_members', 'close_channel'])
      expect(byName.get(name)).toEqual({ readOnlyHint: false, destructiveHint: true });
    expect(byName.get('tool_search')).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    expect(byName.get('tool_call')).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: true });
  });

  test('the tools the orchestrator uses on every message, and the connector tools, stay loaded when Claude Code defers MCP tools', () => {
    const loaded = toolList().tools.filter((t) => t._meta?.['anthropic/alwaysLoad'] === true).map((t) => t.name).sort();
    expect(loaded).toEqual(['react', 'reply', 'send', 'tool_call', 'tool_search', 'typing']);
  });

  test("a metro.box chat's session adds video generation, with the channel tools loaded only on demand, since a chat answers in plain text", () => {
    const chat = toolList(true).tools;
    expect(chat.map((t) => t.name)).toEqual(['generate_video', ...toolList().tools.map((t) => t.name)]);
    expect(chat.filter((t) => t._meta?.['anthropic/alwaysLoad'] === true).map((t) => t.name).sort()).toEqual(['tool_call', 'tool_search']);
  });

  test('a channel lists the tools its station can run, each with its group', () => {
    const station = stationByName('telegram-bot');
    if (station === undefined) throw new Error('no telegram-bot station');
    const tools = channelToolsOf(station);
    expect(tools).toContainEqual({ name: 'send', group: 'write' });
    expect(tools).toContainEqual({ name: 'list_members', group: 'read' });
    expect(tools.some((t) => t.name === 'close_channel')).toBe(false);
    const xmtp = stationByName('xmtp');
    if (xmtp === undefined) throw new Error('no xmtp station');
    expect(channelToolsOf(xmtp)).toContainEqual({ name: 'group_info', group: 'read' });
  });
});
