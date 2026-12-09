import { describe, expect, test } from 'bun:test';
import { APPROVAL_PROPERTY } from '../src/approval-rules.ts';
import { mcpCallsOf, TOOL_CALL_EXAMPLE } from '../src/mcp-server-protocol.ts';
import { connectorLabel, mcpServerTools, memoryTool, toolSearchDescription, type ConnectorLabel } from '../src/mcp-server-tools.ts';

const named = (...keys: string[]): ConnectorLabel[] => keys.map((key) => ({ key, name: key }));
const TOOL_CALL_DESCRIPTION = mcpServerTools(null, 'session')[1]?.description ?? '';
const MANY = Array.from({ length: 40 }, (_, i) => ({ key: `connector-number-${String(i)}`, name: `A long connector name for number ${String(i)}` }));

describe('the two connector tools every agent sees', () => {
  test('are tool_search and tool_call, read-only and destructive, in that order', () => {
    const [search, call] = mcpServerTools(named('notion'));
    expect([search?.name, call?.name]).toEqual(['tool_search', 'tool_call']);
    expect(search?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    expect(call?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: true });
  });

  test('stay well under the 2,048 characters Claude Code keeps of a description, even with many connectors', () => {
    for (const keys of [null, [], named('notion', 'n8n-anderra'), MANY]) expect(toolSearchDescription(keys).length).toBeLessThan(2048);
    expect(toolSearchDescription(named('notion')).length).toBeLessThan(1800);
    expect(TOOL_CALL_DESCRIPTION.length).toBeLessThan(1800);
  });

  test('name each connector after its key, unless the name is only the key in other letters', () => {
    expect(connectorLabel({ key: 'x50-rosa-bonustrack-co', name: 'X50 rosa@bonustrack.co' })).toBe('x50-rosa-bonustrack-co (X50 rosa@bonustrack.co)');
    expect(connectorLabel({ key: 'notion', name: 'Notion' })).toBe('notion');
    expect(connectorLabel({ key: 'n8n', name: ' n8n\n prod ' })).toBe('n8n (n8n prod)');
    expect(toolSearchDescription([{ key: 'notion', name: 'Notion' }, { key: 'n8n-anderra', name: 'n8n Anderra' }])).toContain("This agent's connectors: notion, n8n-anderra (n8n Anderra).");
    expect(toolSearchDescription(MANY)).toContain('connectors: connector-number-0, connector-number-1,');
  });

  test('say how to search and how to call, with an example of each form and of every answer line', () => {
    const search = toolSearchDescription(named('notion', 'linear'));
    expect(search).toContain("Claude Code's ToolSearch");
    expect(search).toContain("This agent's connectors: notion, linear.");
    for (const example of ['"select:notion.search"', '"notion create page"', '"+linear issue"', '<connector>.<tool>', 'tool_call']) expect(search).toContain(example);
    expect(toolSearchDescription([])).toContain('no connectors it may use yet');
    expect(TOOL_CALL_DESCRIPTION).toContain('Always find a tool with tool_search first');
    expect(TOOL_CALL_DESCRIPTION).toContain(`Shape: ${TOOL_CALL_EXAMPLE}`);
    for (const line of ['not_found', 'needs_approval', 'denied or blocked', 'signin', 'unavailable']) expect(TOOL_CALL_DESCRIPTION).toContain(`- ${line}:`);
    expect(TOOL_CALL_DESCRIPTION).toContain('"approval": "<id>"');
  });

  test('every approval line says it waits on metro.box at the link the answer gives, and only the box session waits for a channel message', () => {
    const page = mcpServerTools(named('notion'), 'page')[1]?.description ?? '';
    expect(page).toContain('- needs_approval: it waits on metro.box, at the link the answer gives, where a member of the organization approves it. Tell the person what is waiting and give them that link;');
    expect(page).not.toContain('channel message');
    const owner = mcpServerTools(named('notion'), 'owner')[1]?.description ?? '';
    expect(owner).toBe(page);
    expect(owner).not.toContain('chat');
    expect(TOOL_CALL_DESCRIPTION).toContain('- needs_approval: it waits on metro.box, at the link the answer gives, and Metro posts that link in the chat the request came from. Do not post it there again, and send no message only to say it waits;');
    expect(TOOL_CALL_DESCRIPTION).toContain('give the link only to someone outside that chat, or when no chat asked for the work.');
    expect(TOOL_CALL_DESCRIPTION).not.toContain('Tell the person');
    for (const text of [page, owner, TOOL_CALL_DESCRIPTION]) expect(text).not.toContain('asked in chat');
    for (const text of [page, owner, TOOL_CALL_DESCRIPTION]) expect(text.length).toBeLessThan(1800);
    expect(mcpServerTools(named('notion'))[1]?.description).toBe(TOOL_CALL_DESCRIPTION);
  });

  test("a person's own key reads words for a person, and agents keep theirs", () => {
    const [search, call] = mcpServerTools(named('notion'), 'self');
    expect(search?.description).toStartWith('Search the tools of every connector your organization shares with you:');
    expect(search?.description).toContain('The connectors shared with you: notion.');
    expect(toolSearchDescription([], true)).toContain('No connector is shared with you yet.');
    expect(call?.description).toContain('- needs_approval: it runs with your own access, so it waits for your approval on metro.box');
    for (const text of [search?.description ?? '', call?.description ?? '']) expect(text).not.toContain('this agent');
    expect(toolSearchDescription(named('notion'))).toBe(mcpServerTools(named('notion'), 'page')[0]?.description ?? '');
  });

  test("nothing in a person's tool definitions names an owner, and agents keep every word", () => {
    const person = mcpServerTools(named('notion'), 'self');
    const [search, call] = person;
    expect(search?.description).toEndWith('pass it exactly as "tool" to tool_call. Tools your organization blocked are never returned.');
    expect(call?.description).toContain('- denied or blocked: you or an admin of your organization refused this call, or your organization blocked it. Do not retry it.');
    expect(call?.description).toContain('- signin: the connector must be signed in again. An admin of your organization does it on the Connectors page on metro.box.');
    const approval = { ...APPROVAL_PROPERTY, description: 'The 5-letter approval id, only when repeating a call you or an admin of your organization approved.' };
    for (const schema of [call?.inputSchema, memoryTool(true).inputSchema]) expect(JSON.stringify(schema)).toContain(JSON.stringify(approval));
    for (const text of [JSON.stringify(person), JSON.stringify(memoryTool(true))]) expect(text).not.toMatch(/owner/i);
    for (const tool of person) expect(tool.description.length).toBeLessThan(1800);
    for (const place of ['session', 'page', 'owner'] as const) {
      const agent = JSON.stringify(mcpServerTools(named('notion'), place));
      for (const line of ['Tools the owner blocked are never returned.', '- denied or blocked: the owner refused or blocked this call. Do not retry it.', "- signin: the connector must be signed in again. Tell the owner to do it on the organization's Connectors page on metro.box.", JSON.stringify(APPROVAL_PROPERTY)]) expect(agent).toContain(line);
    }
    expect(JSON.stringify(memoryTool().inputSchema)).toContain(JSON.stringify(APPROVAL_PROPERTY));
  });

  test('a malformed tool_call answers with the expected shape', () => {
    for (const bad of [{}, { calls: [] }, { calls: [{ tool: 'nope' }] }, { calls: [{ tool: 'notion.search', arguments: 'x' }] }, { tool: 'notion.search' }])
      expect(() => mcpCallsOf(bad)).toThrow(`Expected: ${TOOL_CALL_EXAMPLE}`);
  });
});
