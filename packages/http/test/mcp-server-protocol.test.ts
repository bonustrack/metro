import { describe, expect, test } from 'bun:test';
import { connectorKeys } from '@metro-labs/core/connector-keys';
import { APPROVAL_AUDIENCE_MAX, approvalIdsOf, approvalsMeta, chatAskersOf, chatCallMeta, chatUsersOfHeader, MCP_CALLS_MAX, MCP_FIND_MAX, MCP_TOKEN_RE, mcpAnswerOf, mcpApprovalsOf, mcpCallsOf, mcpFindRequestOf, mcpTokenHashOf, splitMcpTool } from '../src/mcp-server-protocol.ts';

describe('the mcp.metro.box protocol', () => {
  test('tool names are <connector key>.<tool>', () => {
    expect(splitMcpTool('notion.search')).toEqual({ connector: 'notion', tool: 'search' });
    expect(splitMcpTool('n8n-anderra.get_workflow_details')).toEqual({ connector: 'n8n-anderra', tool: 'get_workflow_details' });
    for (const bad of ['notion', '.search', 'Notion.search', 'notion.', 'a b.c', `${'a'.repeat(64)}.x`]) expect(splitMcpTool(bad)).toBeNull();
  });

  test('every connector key makes a valid <connector>.<tool> name, even a long one with a suffix', () => {
    const long = 'a'.repeat(70);
    for (const key of connectorKeys([{ id: '1', name: long }, { id: '2', name: long }]).values()) expect(splitMcpTool(`${key}.search`)).toEqual({ connector: key, tool: 'search' });
  });

  test('find requests default to 5 results and cap at 20', () => {
    expect(mcpFindRequestOf({ query: ' notion page ' })).toEqual({ query: 'notion page', max_results: 5 });
    expect(mcpFindRequestOf({ query: 'select:notion.search', max_results: 99 }).max_results).toBe(MCP_FIND_MAX);
    for (const bad of [{}, { query: '' }, { query: 'x'.repeat(501) }, { query: 'a', max_results: 0 }, { query: 'a', max_results: 1.5 }]) expect(() => mcpFindRequestOf(bad)).toThrow();
  });

  test('calls take 1 to 10 named tools with object arguments and an optional 5-letter approval id', () => {
    expect(mcpCallsOf({ calls: [{ tool: 'notion.search', arguments: { query: 'x' } }] })).toEqual([{ tool: 'notion.search', arguments: { query: 'x' } }]);
    expect(mcpCallsOf({ calls: [{ tool: 'linear.create', approval: 'abcde' }] })).toEqual([{ tool: 'linear.create', arguments: {}, approval: 'abcde' }]);
    expect(() => mcpCallsOf({ calls: [{ tool: 'linear.create', approval: 'ABCDE' }] })).toThrow('5-letter');
    expect(() => mcpCallsOf({ calls: [{ tool: 'linear.create', approval: 'abcdl' }] })).toThrow('5-letter');
    expect(() => mcpCallsOf({ calls: [] })).toThrow();
    expect(() => mcpCallsOf({ calls: Array.from({ length: MCP_CALLS_MAX + 1 }, () => ({ tool: 'a.b' })) })).toThrow();
    expect(() => mcpCallsOf({ calls: [{ tool: 'search' }] })).toThrow('<connector>.<tool>');
    expect(() => mcpCallsOf({ calls: [{ tool: 'a.b', arguments: [] }] })).toThrow('must be an object');
  });

  test('daemon requests and answers are read strictly', () => {
    expect(MCP_TOKEN_RE.test(`mcp_${'A'.repeat(43)}`)).toBe(true);
    expect(mcpTokenHashOf({ tokenHash: 'a'.repeat(43) })).toBe('a'.repeat(43));
    expect(() => mcpTokenHashOf({ tokenHash: 'short' })).toThrow();
    expect(mcpApprovalsOf({ approvals: [{ id: 'abcde', connector: 'notion', tool: 'update_page', preview: '{}', requestedAt: 1 }, { id: 'bad' }] })).toHaveLength(1);
    expect(mcpAnswerOf({ id: 'abcde', decision: 'allow' })).toEqual({ id: 'abcde', decision: 'allow' });
    expect(() => mcpAnswerOf({ id: 'abcde', decision: 'maybe' })).toThrow();
  });

  test('an approval says who made the call when the server knows it, and an unknown origin is read as none', () => {
    const base = { id: 'abcde', connector: 'notion', tool: 'update_page', preview: '{}', requestedAt: 1 };
    const read = (extra: Record<string, unknown>) => mcpApprovalsOf({ approvals: [{ ...base, ...extra }] })[0];
    expect(read({})).toEqual(base);
    expect(read({ origin: 'box', keyLabel: 'ignored' })).toEqual({ ...base, origin: 'box' });
    expect(read({ origin: 'key', keyLabel: ' Laptop ' })).toEqual({ ...base, origin: 'key', keyLabel: 'Laptop' });
    expect(read({ origin: 'key', keyLabel: 'Lap\ntop\u0007' })).toEqual({ ...base, origin: 'key', keyLabel: 'Laptop' });
    expect(read({ origin: 'key' })).toEqual({ ...base, origin: 'key' });
    expect(read({ origin: 'key', keyLabel: 'x'.repeat(65) })).toEqual({ ...base, origin: 'key' });
    expect(read({ origin: 'key', keyLabel: 7 })).toEqual({ ...base, origin: 'key' });
    expect(read({ origin: 'remote', keyLabel: 'Laptop' })).toEqual(base);
    expect(read({ origin: 3 })).toEqual(base);
  });

  test('an approval may carry the connector name, read on one line, and a server without it still reads', () => {
    const base = { id: 'abcde', connector: 'gmail-fabien', tool: 'draft', preview: '{}', requestedAt: 1 };
    const read = (extra: Record<string, unknown>) => mcpApprovalsOf({ approvals: [{ ...base, ...extra }] })[0];
    expect(read({})).toEqual(base);
    expect(read({ connectorName: ' Gmail (Fabien) ' })).toEqual({ ...base, connectorName: 'Gmail (Fabien)' });
    expect(read({ connectorName: 'Gmail\nApprove\u0007' })?.connectorName).toBe('Gmail Approve');
    expect(read({ connectorName: 'x'.repeat(300) })?.connectorName).toHaveLength(256);
    for (const odd of ['', '  ', '\n', 7, null, { name: 'x' }]) expect(read({ connectorName: odd })).toEqual(base);
  });

  test('an approval may name who may answer it: absent is an older server, null is every member, and a list keeps only user ids', () => {
    const base = { id: 'abcde', connector: 'notion', tool: 'update_page', preview: '{}', requestedAt: 1 };
    const read = (extra: Record<string, unknown>) => mcpApprovalsOf({ approvals: [{ ...base, ...extra }] })[0];
    expect(read({})).toEqual(base);
    expect(read({ audience: null })).toEqual({ ...base, audience: null });
    expect(read({ audience: ['user_01ALICE', 'user_01BOB', 'user_01ALICE'] })?.audience).toEqual(['user_01ALICE', 'user_01BOB']);
    expect(read({ audience: ['user_01ALICE', '../x', 7] })?.audience).toEqual(['user_01ALICE']);
    expect(read({ audience: [] })?.audience).toEqual([]);
    for (const odd of ['user_01ALICE', 7, { users: [] }]) expect(read({ audience: odd })?.audience).toEqual([]);
    expect(read({ audience: Array.from({ length: APPROVAL_AUDIENCE_MAX + 5 }, (_, i) => `user_${String(i)}`) })?.audience).toHaveLength(APPROVAL_AUDIENCE_MAX);
  });
});

describe('who asked for a chat call', () => {
  test('rides in the call metadata; absent is not a chat call, anything malformed names nobody', () => {
    expect(chatAskersOf({ _meta: chatCallMeta(['user_01ALICE', 'user_01BOB', 'user_01ALICE']) })).toEqual(['user_01ALICE', 'user_01BOB']);
    expect(chatAskersOf({})).toBeNull();
    expect(chatAskersOf({ _meta: { 'claudecode/toolUseId': 'toolu_1' } })).toBeNull();
    expect(chatAskersOf({ _meta: chatCallMeta([]) })).toEqual([]);
    for (const bad of [null, 'user_01ALICE', { users: 'user_01ALICE' }, { users: ['../x'] }, { users: ['user_01ALICE', 7] }, { users: Array.from({ length: 21 }, (_, i) => `user_${String(i)}`) }])
      expect(chatAskersOf({ _meta: { 'box.metro/chat': bad } })).toEqual([]);
  });

  test('rides in a model request as a comma separated header, read by the same rule', () => {
    expect(chatUsersOfHeader('user_01ALICE, user_01BOB,user_01ALICE')).toEqual(['user_01ALICE', 'user_01BOB']);
    expect(chatUsersOfHeader(['user_01ALICE', 'user_01BOB'])).toEqual(['user_01ALICE', 'user_01BOB']);
    expect(chatUsersOfHeader(undefined)).toEqual([]);
    expect(chatUsersOfHeader(' , ')).toEqual([]);
    for (const bad of ['user_01ALICE,../x', 'user 01', Array.from({ length: 21 }, (_, i) => `user_${String(i)}`).join(',')]) expect(chatUsersOfHeader(bad)).toEqual([]);
  });
});

describe('the approvals a tool_call answer names', () => {
  test('are read from its metadata; an answer without the list is an older server', () => {
    expect(approvalIdsOf({ content: [], _meta: approvalsMeta(['abcde', 'bcdef']) })).toEqual(['abcde', 'bcdef']);
    expect(approvalIdsOf({ content: [], _meta: approvalsMeta([]) })).toEqual([]);
    expect(approvalIdsOf({ content: [] })).toBeNull();
    expect(approvalIdsOf({ content: [], _meta: { 'box.metro/approvals': ['ABCDE', 7, 'abcde'] } })).toEqual(['abcde']);
  });
});
