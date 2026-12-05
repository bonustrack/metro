import { parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { APPROVAL_ID_RE } from './approval-rules.js';
import { CHAT_USER_RE } from './chat-ticket.js';
import { EVENT_ID_RE, EVENT_NAME_RE, SENDER_ID_RE } from './mcp-events.js';

export const MCP_PATHS = { token: '/v1/token', approvals: '/v1/approvals', answer: '/v1/approvals/answer', inbox: '/v1/inbox' } as const;
export const MCP_EVENTS_PATH = '/v1/events/';
export const MCP_RECEIVER_PATH = '/.well-known/mcp-webhook-receiver.json';
export const MCP_INBOX_WAIT_MS = 25_000;
export const MCP_SETTLED_MAX = 100;
export const MCP_FIND_DEFAULT = 5;
export const MCP_FIND_MAX = 20;
export const MCP_CALLS_MAX = 10;
const MCP_QUERY_MAX = 500;
export const MCP_APPROVAL_WAIT_MS = 25_000;
export const TOOL_SEARCH = 'tool_search';
export const TOOL_CALL = 'tool_call';
export const SKILL_TOOL = 'skill';
export const SKILL_FILE_TOOL = 'skill_file';
export const TOOL_CALL_EXAMPLE = '{"calls":[{"tool":"notion.search","arguments":{"query":"roadmap"}}]}';

const EXPECTED = ` Expected: ${TOOL_CALL_EXAMPLE}, with names as tool_search returns them.`;
export const MCP_TOKEN_RE = /^mcp_[A-Za-z0-9_-]{43}$/;
export const MCP_CHAT_META = 'box.metro/chat';
export const MCP_APPROVALS_META = 'box.metro/approvals';
export const MCP_THREAD_META = 'box.metro/thread';
export const MCP_BY_META = 'box.metro/by';
export const CHAT_ASKERS_MAX = 20;

export type McpErrorCode = 'blocked' | 'needs_approval' | 'denied' | 'not_found' | 'signin' | 'unavailable' | 'vendor_error' | 'invalid';

export interface McpFindRequest {
  query: string;
  max_results: number;
}

export interface McpCall {
  tool: string;
  arguments: Record<string, unknown>;
  approval?: string;
}

type McpApprovalOrigin = 'box' | 'key';

const KEY_LABEL_MAX = 64;
const CONNECTOR_NAME_MAX = 256;

export interface McpApproval {
  id: string;
  connector: string;
  connectorName?: string;
  tool: string;
  preview: string;
  requestedAt: number;
  origin?: McpApprovalOrigin;
  keyLabel?: string;
}

export type McpDecision = 'allow' | 'deny';

const TOOL_RE = /^([a-z0-9][a-z0-9-]{0,62})\.([A-Za-z0-9_][A-Za-z0-9_.:/-]{0,127})$/;

export function splitMcpTool(name: string): { connector: string; tool: string } | null {
  const match = TOOL_RE.exec(name);
  return match === null ? null : { connector: match[1] ?? '', tool: match[2] ?? '' };
}

export function mcpFindRequestOf(raw: unknown): McpFindRequest {
  if (!isRecord(raw) || typeof raw.query !== 'string' || raw.query.trim() === '' || raw.query.length > MCP_QUERY_MAX) throw new Error('tool_search needs a query of 1 to 500 characters.');
  const wanted = raw.max_results ?? MCP_FIND_DEFAULT;
  if (typeof wanted !== 'number' || !Number.isInteger(wanted) || wanted < 1) throw new Error('max_results must be a whole number from 1.');
  return { query: raw.query.trim(), max_results: Math.min(wanted, MCP_FIND_MAX) };
}

function callOf(raw: unknown): McpCall {
  if (!isRecord(raw) || typeof raw.tool !== 'string' || splitMcpTool(raw.tool) === null) throw new Error(`Each call needs a tool named <connector>.<tool>, as tool_search returns it.${EXPECTED}`);
  const args = raw.arguments ?? {};
  if (!isRecord(args)) throw new Error(`The arguments of ${raw.tool} must be an object.${EXPECTED}`);
  if (raw.approval !== undefined && (typeof raw.approval !== 'string' || !APPROVAL_ID_RE.test(raw.approval))) throw new Error('approval must be the 5-letter id the approval request gave.');
  return { tool: raw.tool, arguments: args, ...(typeof raw.approval === 'string' ? { approval: raw.approval } : {}) };
}

export const chatCallMeta = (users: readonly string[]): Record<string, unknown> => ({ [MCP_CHAT_META]: { users: users.slice(0, CHAT_ASKERS_MAX) } });

export function chatAskersOf(params: unknown): string[] | null {
  const meta = isRecord(params) && isRecord(params._meta) ? params._meta[MCP_CHAT_META] : undefined;
  if (meta === undefined) return null;
  const users: unknown[] = isRecord(meta) && Array.isArray(meta.users) ? meta.users : [];
  const named = users.filter((user): user is string => typeof user === 'string' && CHAT_USER_RE.test(user));
  return named.length === users.length && named.length <= CHAT_ASKERS_MAX ? [...new Set(named)] : [];
}

export const approvalsMeta = (ids: readonly string[]): Record<string, unknown> => ({ [MCP_APPROVALS_META]: [...ids] });

export function approvalIdsOf(result: unknown): string[] | null {
  const ids = isRecord(result) && isRecord(result._meta) ? result._meta[MCP_APPROVALS_META] : undefined;
  if (!Array.isArray(ids)) return null;
  return ids.filter((id): id is string => typeof id === 'string' && APPROVAL_ID_RE.test(id)).slice(0, MCP_CALLS_MAX);
}

export function mcpCallsOf(raw: unknown): McpCall[] {
  const calls = isRecord(raw) ? raw.calls : undefined;
  if (!Array.isArray(calls) || calls.length === 0 || calls.length > MCP_CALLS_MAX) throw new Error(`tool_call needs 1 to ${String(MCP_CALLS_MAX)} calls in "calls".${EXPECTED}`);
  return calls.map(callOf);
}

export function mcpTokenHashOf(raw: unknown): string {
  if (!isRecord(raw) || typeof raw.tokenHash !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(raw.tokenHash)) throw new Error('tokenHash must be the base64url SHA-256 of the MCP token.');
  return raw.tokenHash;
}

function originOf(raw: Record<string, unknown>): Pick<McpApproval, 'origin' | 'keyLabel'> {
  if (raw.origin === 'box') return { origin: 'box' };
  if (raw.origin !== 'key') return {};
  const label = typeof raw.keyLabel === 'string' ? raw.keyLabel.replace(/\p{Cc}/gu, '').trim() : '';
  return label === '' || label.length > KEY_LABEL_MAX ? { origin: 'key' } : { origin: 'key', keyLabel: label };
}

function connectorNameOf(raw: unknown): Pick<McpApproval, 'connectorName'> {
  const name = typeof raw === 'string' ? raw.replace(/\p{Cc}/gu, ' ').trim().slice(0, CONNECTOR_NAME_MAX) : '';
  return name === '' ? {} : { connectorName: name };
}

function approvalOf(raw: unknown): McpApproval | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !APPROVAL_ID_RE.test(raw.id) || typeof raw.connector !== 'string' || typeof raw.tool !== 'string' || typeof raw.preview !== 'string' || typeof raw.requestedAt !== 'number') return null;
  return { id: raw.id, connector: raw.connector, ...connectorNameOf(raw.connectorName), tool: raw.tool, preview: raw.preview, requestedAt: raw.requestedAt, ...originOf(raw) };
}

export function mcpApprovalsOf(raw: unknown): McpApproval[] {
  if (!isRecord(raw) || !Array.isArray(raw.approvals)) throw new Error('Mcp sent an unreadable approval list.');
  return raw.approvals.map(approvalOf).filter((row): row is McpApproval => row !== null);
}

export function mcpAnswerOf(raw: unknown): { id: string; decision: McpDecision } {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !APPROVAL_ID_RE.test(raw.id) || (raw.decision !== 'allow' && raw.decision !== 'deny')) throw new Error('An answer needs the approval id and allow or deny.');
  return { id: raw.id, decision: raw.decision };
}

export type McpEventOutcome = 'delivered' | 'paused';

export interface McpSettled {
  id: string;
  outcome: McpEventOutcome;
}

interface McpEventConnector {
  id: string;
  key: string;
  name: string;
}

export interface McpConnectorEvent {
  id: string;
  connector: McpEventConnector;
  event: string;
  eventId: string;
  timestamp: string;
  data: Record<string, unknown>;
  sender?: string;
  senderVerified?: boolean;
}

const CONNECTOR_KEY_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

function settledOf(raw: unknown): McpSettled {
  const id = isRecord(raw) ? parseId(raw.id) : null;
  if (!isRecord(raw) || id === null || (raw.outcome !== 'delivered' && raw.outcome !== 'paused')) throw new Error('Each settled event needs its id and delivered or paused.');
  return { id, outcome: raw.outcome };
}

export function mcpSettledOf(raw: unknown): McpSettled[] {
  const settled = isRecord(raw) ? (raw.settled ?? []) : undefined;
  if (!Array.isArray(settled) || settled.length > MCP_SETTLED_MAX) throw new Error(`settled must be a list of at most ${String(MCP_SETTLED_MAX)} events.`);
  return settled.map(settledOf);
}

function eventConnectorOf(raw: unknown): McpEventConnector | null {
  if (!isRecord(raw) || typeof raw.key !== 'string' || !CONNECTOR_KEY_RE.test(raw.key) || typeof raw.name !== 'string') return null;
  const id = parseId(raw.id);
  const name = raw.name.replace(/\p{Cc}/gu, ' ').trim().slice(0, CONNECTOR_NAME_MAX);
  return id === null ? null : { id, key: raw.key, name: name === '' ? raw.key : name };
}

const matching = (raw: unknown, shape: RegExp): string | null => (typeof raw === 'string' && shape.test(raw) ? raw : null);

function timeOf(raw: unknown): string | null {
  const time = typeof raw === 'string' ? Date.parse(raw) : Number.NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function connectorEventOf(raw: unknown): McpConnectorEvent | null {
  if (!isRecord(raw) || !isRecord(raw.data)) return null;
  const id = parseId(raw.id);
  const connector = eventConnectorOf(raw.connector);
  const event = matching(raw.event, EVENT_NAME_RE);
  const eventId = matching(raw.eventId, EVENT_ID_RE);
  const timestamp = timeOf(raw.timestamp);
  if (id === null || connector === null || event === null || eventId === null || timestamp === null) return null;
  const sender = matching(raw.sender, SENDER_ID_RE);
  return {
    id,
    connector,
    event,
    eventId,
    timestamp,
    data: raw.data,
    ...(sender === null ? {} : { sender }),
    ...(typeof raw.senderVerified === 'boolean' ? { senderVerified: raw.senderVerified } : {}),
  };
}

export function mcpInboxOf(raw: unknown): McpConnectorEvent[] {
  if (!isRecord(raw) || !Array.isArray(raw.events)) throw new Error('Mcp sent an unreadable event list.');
  return raw.events.map(connectorEventOf).filter((event): event is McpConnectorEvent => event !== null);
}

export type SkillThread = 'main' | 'worker' | 'chat';
export type SkillUseBy = 'model' | 'person';

const SKILL_THREADS: readonly SkillThread[] = ['main', 'worker', 'chat'];
const SKILL_USERS: readonly SkillUseBy[] = ['model', 'person'];
const SKILL_NAME_MAX = 64;
const SKILL_PATH_MAX = 240;
const SKILL_REVISION_MAX = 2_147_483_647;
export const SKILL_ARGUMENTS_MAX = 20_000;

export interface SkillRequest {
  name: string;
  arguments?: string;
}

export interface SkillFileRequest {
  name: string;
  path: string;
  revision?: number;
}

export interface SkillUseMeta {
  thread: SkillThread | null;
  by: SkillUseBy;
}

function skillNameOf(raw: unknown, tool: string): string {
  if (typeof raw !== 'string' || raw === '' || raw.length > SKILL_NAME_MAX) throw new Error(`${tool} needs "name", the name of one of this agent's skills (1 to ${String(SKILL_NAME_MAX)} characters).`);
  return raw;
}

export function skillRequestOf(raw: unknown): SkillRequest {
  const input = isRecord(raw) ? raw : {};
  const name = skillNameOf(input.name, SKILL_TOOL);
  if (input.arguments === undefined) return { name };
  if (typeof input.arguments !== 'string' || input.arguments.length > SKILL_ARGUMENTS_MAX) throw new Error(`arguments must be text of at most ${String(SKILL_ARGUMENTS_MAX)} characters.`);
  return { name, arguments: input.arguments };
}

export function skillFileRequestOf(raw: unknown): SkillFileRequest {
  const input = isRecord(raw) ? raw : {};
  const name = skillNameOf(input.name, SKILL_FILE_TOOL);
  if (typeof input.path !== 'string' || input.path === '' || input.path.length > SKILL_PATH_MAX) throw new Error(`${SKILL_FILE_TOOL} needs "path", a file path of the skill as the skill tool lists it (1 to ${String(SKILL_PATH_MAX)} characters).`);
  if (input.revision === undefined) return { name, path: input.path };
  if (typeof input.revision !== 'number' || !Number.isInteger(input.revision) || input.revision < 1 || input.revision > SKILL_REVISION_MAX) throw new Error('revision must be the revision number the skill tool answered.');
  return { name, path: input.path, revision: input.revision };
}

export function skillUseOf(params: unknown): SkillUseMeta {
  const meta = isRecord(params) && isRecord(params._meta) ? params._meta : {};
  const thread = SKILL_THREADS.find((value) => value === meta[MCP_THREAD_META]) ?? null;
  const by = SKILL_USERS.find((value) => value === meta[MCP_BY_META]) ?? 'model';
  return { thread, by };
}
