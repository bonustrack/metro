import { MCP_CALLS_MAX } from '@metro-labs/http/mcp-server-protocol';
import type { ApprovalPlace } from '@metro-labs/http/mcp-server-tools';
import { isTokenIdentity } from '@metro-labs/connectors/db/agent-tokens';
import { isMemberIdentity } from '@metro-labs/connectors/db/member-tokens';
import type { McpIdentity } from './identity.js';

export { TOOL_CALL, TOOL_SEARCH } from '@metro-labs/http/mcp-server-protocol';

const SEARCH_FIRST = 'Their tools are not listed here: call tool_search first, with keywords or with select:<connector>.<tool>, to get each tool\'s name, description and JSON schema.';
const THEN_CALL = `Then run them with tool_call, naming each tool exactly as tool_search returned it, with arguments that match its schema. Up to ${String(MCP_CALLS_MAX)} independent calls run in parallel in one tool_call.`;

export const MCP_INSTRUCTIONS = [
  'This server runs the tools of the connectors the owner gave this agent on metro.box: third-party tools like Notion, n8n or Gmail, reached only through tool_search then tool_call, from a worker.',
  SEARCH_FIRST,
  THEN_CALL,
  'Tools the owner blocked never appear. When a call answers needs_approval, it waits on metro.box, at the link the answer gives, and Metro posts that link in the chat the request came from: do not post it there again, and send no message only to say it waits; give the link only to someone outside that chat, or when no chat asked for the work. Wait until you are told it was approved, then repeat the same call with the same arguments and the approval id. An approval works once.',
].join(' ');

const KEY_INTRO = 'This server runs the tools of the connectors the owner gave this agent on metro.box: third-party tools like Notion, n8n or Gmail, reached only through tool_search then tool_call.';

export const KEY_INSTRUCTIONS = [
  KEY_INTRO,
  SEARCH_FIRST,
  THEN_CALL,
  'Tools the owner blocked never appear. When a call answers needs_approval, it waits on metro.box, at the link the answer gives: tell the person what is waiting and give them that link, where a member of the organization approves it. Once approved, repeat the same call with the same arguments and the approval id, within 10 minutes. An approval works once.',
].join(' ');

export const MEMORY_INSTRUCTION = 'This agent has a memory: before any task, call memory with view /memories/MEMORY.md, and save what lasts as you work.';

const MEMORY_ONLY_INTRO = "This server keeps this agent's long-term memory on metro.box, read and changed with the memory tool.";

export const MEMBER_INSTRUCTIONS = [
  'This server runs, with your own access, the tools of the connectors your organization shares with you on metro.box: third-party tools like Notion, n8n or Gmail, reached only through tool_search then tool_call.',
  SEARCH_FIRST,
  THEN_CALL,
  'Tools your organization blocked never appear. When a call answers needs_approval, it waits for your approval on metro.box, at the link the answer gives (an admin can answer it too): show that link. Once approved, repeat the same call with the same arguments and the approval id, within 10 minutes. An approval works once.',
].join(' ');

const MEMBER_MEMORY = 'The memory tool reads and changes the memory collections shared with you: view /memories lists them.';

const MEMBER_MEMORY_ONLY = 'This server gives you, with your own access, the memory collections your organization shares with you on metro.box, read and changed with the memory tool: view /memories lists them.';

export function approvalPlace(identity: McpIdentity): ApprovalPlace {
  if (isMemberIdentity(identity)) return 'self';
  if (!isTokenIdentity(identity)) return 'session';
  return identity.remote ? 'page' : 'owner';
}

const keyScopes = (identity: McpIdentity): readonly string[] | null => (isMemberIdentity(identity) || isTokenIdentity(identity) ? identity.scopes : null);

export const mayUseConnectors = (identity: McpIdentity): boolean => keyScopes(identity)?.includes('connectors') ?? true;

export const mayUseMemory = (identity: McpIdentity): boolean => keyScopes(identity)?.includes('memory') ?? true;

export const maySaveSkills = (identity: McpIdentity): boolean => mayUseConnectors(identity) && (!isMemberIdentity(identity) || identity.admin);

function memberInstructions(identity: McpIdentity): string {
  const connectors = mayUseConnectors(identity);
  if (!mayUseMemory(identity)) return MEMBER_INSTRUCTIONS;
  return connectors ? `${MEMBER_INSTRUCTIONS} ${MEMBER_MEMORY}` : MEMBER_MEMORY_ONLY;
}

export function instructionsFor(identity: McpIdentity): string {
  if (isMemberIdentity(identity)) return memberInstructions(identity);
  if (!isTokenIdentity(identity)) return MCP_INSTRUCTIONS;
  const parts = [mayUseConnectors(identity) ? KEY_INSTRUCTIONS : MEMORY_ONLY_INTRO];
  if (mayUseMemory(identity)) parts.push(MEMORY_INSTRUCTION);
  return parts.join(' ');
}
