import { parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { SKILL_FILES_MAX, SKILL_NAME } from '@metro-labs/core/skill-source';
import { FORWARD_META, SKILL_FILE_TOOL, SKILL_SAVE_TOOL, SKILL_TOOL } from '@metro-labs/core/skill-use';
import { APPROVAL_ID_RE } from './approval-rules.js';
import { CHAT_USER_RE } from './chat-ticket.js';
import { CHAT_ID_RE, EVENT_ID_RE, EVENT_NAME_RE, SENDER_ID_RE } from './mcp-events.js';

export const MCP_PATHS = { token: '/v1/token', approvals: '/v1/approvals', answer: '/v1/approvals/answer', say: '/v1/approvals/say', inbox: '/v1/inbox' } as const;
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
export { FORWARD_META, SKILL_FILE_TOOL, SKILL_SAVE_TOOL, SKILL_TOOL };
export const TOOL_CALL_EXAMPLE = '{"calls":[{"tool":"notion.search","arguments":{"query":"roadmap"}}]}';

const EXPECTED = ` Expected: ${TOOL_CALL_EXAMPLE}, with names as tool_search returns them.`;
export const MCP_TOKEN_RE = /^mcp_[A-Za-z0-9_-]{43}$/;
export const RULES_METHOD = 'metro/rules';
export const BOX_VERSION_HEADER = 'x-metro-version';
export const BOX_SKILLS_HEADER = 'x-metro-skills';
export const BUILTIN_SKILLS_SIGNAL = 'builtin';
export const BOX_MEMORY_HEADER = 'x-metro-memory';
export const MEMORY_TOOL_SIGNAL = 'tool';
export const MEMORY_TOOL = 'memory';
export const MEMORY_METHOD = 'metro/memory';
export const MEMORY_WRITER_META = 'box.metro/writer';
export const SESSIONS_TOOL = 'sessions';
export const MCP_CHAT_META = 'box.metro/chat';
export const MCP_APPROVALS_META = 'box.metro/approvals';
export const CHAT_ASKERS_MAX = 20;
export const APPROVAL_AUDIENCE_MAX = 1000;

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
  audience?: string[] | null;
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

const isUser = (user: unknown): user is string => typeof user === 'string' && CHAT_USER_RE.test(user);

function askersOf(users: readonly unknown[]): string[] {
  const named = users.filter(isUser);
  return named.length === users.length && named.length <= CHAT_ASKERS_MAX ? [...new Set(named)] : [];
}

export function chatAskersOf(params: unknown): string[] | null {
  const meta = isRecord(params) && isRecord(params._meta) ? params._meta[MCP_CHAT_META] : undefined;
  if (meta === undefined) return null;
  return askersOf(isRecord(meta) && Array.isArray(meta.users) ? meta.users : []);
}

export function chatUsersOfHeader(raw: string | string[] | undefined): string[] {
  if (raw === undefined) return [];
  const text = Array.isArray(raw) ? raw.join(',') : raw;
  return askersOf(text.split(',').map((user) => user.trim()).filter((user) => user !== ''));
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

function audienceOf(raw: unknown): Pick<McpApproval, 'audience'> {
  if (raw === undefined) return {};
  if (raw === null) return { audience: null };
  return { audience: Array.isArray(raw) ? [...new Set(raw.filter(isUser))].slice(0, APPROVAL_AUDIENCE_MAX) : [] };
}

function approvalOf(raw: unknown): McpApproval | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !APPROVAL_ID_RE.test(raw.id) || typeof raw.connector !== 'string' || typeof raw.tool !== 'string' || typeof raw.preview !== 'string' || typeof raw.requestedAt !== 'number') return null;
  return { id: raw.id, connector: raw.connector, ...connectorNameOf(raw.connectorName), tool: raw.tool, preview: raw.preview, requestedAt: raw.requestedAt, ...originOf(raw), ...audienceOf(raw.audience) };
}

export function mcpApprovalsOf(raw: unknown): McpApproval[] {
  if (!isRecord(raw) || !Array.isArray(raw.approvals)) throw new Error('Mcp sent an unreadable approval list.');
  return raw.approvals.map(approvalOf).filter((row): row is McpApproval => row !== null);
}

export function mcpAnswerOf(raw: unknown): { id: string; decision: McpDecision } {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !APPROVAL_ID_RE.test(raw.id) || (raw.decision !== 'allow' && raw.decision !== 'deny')) throw new Error('An answer needs the approval id and allow or deny.');
  return { id: raw.id, decision: raw.decision };
}

export type ApprovalSay = 'asked' | 'approved' | 'denied' | 'expired';

export interface McpSay {
  id: string;
  say: ApprovalSay;
  connector: string;
  chat: string;
  tool?: string;
}

const SAYS: ReadonlySet<unknown> = new Set<ApprovalSay>(['asked', 'approved', 'denied', 'expired']);
const isSay = (value: unknown): value is ApprovalSay => SAYS.has(value);
export const SAY_TOOL_RE = /^[A-Za-z0-9_-]{1,120}$/;

export function mcpSayOf(raw: unknown): McpSay {
  const input = isRecord(raw) ? raw : {};
  const connector = parseId(input.connector);
  const id = matching(input.id, APPROVAL_ID_RE);
  const chat = matching(input.chat, CHAT_ID_RE);
  if (connector === null || id === null || chat === null || !isSay(input.say)) throw new Error('A chat notice needs the approval id, the connector, the chat and what to say.');
  const tool = matching(input.tool, SAY_TOOL_RE);
  return { id, say: input.say, connector, chat, ...(tool === null ? {} : { tool }) };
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
  chat?: string;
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

function whoAndWhere(raw: Record<string, unknown>): Pick<McpConnectorEvent, 'sender' | 'senderVerified' | 'chat'> {
  const sender = matching(raw.sender, SENDER_ID_RE);
  const chat = matching(raw.chat, CHAT_ID_RE);
  return {
    ...(sender === null ? {} : { sender }),
    ...(typeof raw.senderVerified === 'boolean' ? { senderVerified: raw.senderVerified } : {}),
    ...(chat === null ? {} : { chat }),
  };
}

function connectorEventOf(raw: unknown): McpConnectorEvent | null {
  if (!isRecord(raw) || !isRecord(raw.data)) return null;
  const id = parseId(raw.id);
  const connector = eventConnectorOf(raw.connector);
  const event = matching(raw.event, EVENT_NAME_RE);
  const eventId = matching(raw.eventId, EVENT_ID_RE);
  const timestamp = timeOf(raw.timestamp);
  if (id === null || connector === null || event === null || eventId === null || timestamp === null) return null;
  return {
    id,
    connector,
    event,
    eventId,
    timestamp,
    data: raw.data,
    ...whoAndWhere(raw),
  };
}

export function mcpInboxOf(raw: unknown): McpConnectorEvent[] {
  if (!isRecord(raw) || !Array.isArray(raw.events)) throw new Error('Mcp sent an unreadable event list.');
  return raw.events.map(connectorEventOf).filter((event): event is McpConnectorEvent => event !== null);
}

const SKILL_NAME_MAX = 64;
const SKILL_PATH_MAX = 240;
const SKILL_REVISION_MAX = 2_147_483_647;
export const SKILL_ARGUMENTS_MAX = 20_000;
export const SKILL_SAVE_TEXT_MAX = 3 * 1024 * 1024;

export interface SkillRequest {
  name: string;
  arguments?: string;
}

export interface SkillSaveFile {
  path: string;
  text: string;
}

export interface SkillSaveRequest {
  name: string;
  files: SkillSaveFile[];
  remove: string[];
  revision?: number;
}

export interface SkillFileRequest {
  name: string;
  path: string;
  revision?: number;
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

function skillRevisionOf(raw: unknown): { revision?: number } {
  if (raw === undefined) return {};
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > SKILL_REVISION_MAX) throw new Error('revision must be the revision number the skill tool answered.');
  return { revision: raw };
}

export function skillFileRequestOf(raw: unknown): SkillFileRequest {
  const input = isRecord(raw) ? raw : {};
  const name = skillNameOf(input.name, SKILL_FILE_TOOL);
  if (typeof input.path !== 'string' || input.path === '' || input.path.length > SKILL_PATH_MAX) throw new Error(`${SKILL_FILE_TOOL} needs "path", a file path of the skill as the skill tool lists it (1 to ${String(SKILL_PATH_MAX)} characters).`);
  return { name, path: input.path, ...skillRevisionOf(input.revision) };
}

const SAVE_KEYS: ReadonlySet<string> = new Set(['name', 'files', 'remove', 'revision']);
const SAVE_FILE_KEYS: ReadonlySet<string> = new Set(['path', 'text']);
const PATH_EXAMPLE = 'relative to the skill, like SKILL.md or scripts/report.py';

function onlyKeys(raw: Record<string, unknown>, allowed: ReadonlySet<string>, what: string): void {
  const other = Object.keys(raw).find((key) => !allowed.has(key));
  if (other !== undefined) throw new Error(`${what} takes only ${[...allowed].join(', ')}, not ${other.slice(0, 64)}.`);
}

function savePathOf(raw: unknown, what: string): string {
  if (typeof raw !== 'string' || raw === '' || raw.length > SKILL_PATH_MAX) throw new Error(`${what} needs a path of 1 to ${String(SKILL_PATH_MAX)} characters, ${PATH_EXAMPLE}.`);
  return raw;
}

function saveFileOf(raw: unknown): SkillSaveFile {
  if (!isRecord(raw)) throw new Error(`Each file is {"path": "<path>", "text": "<its whole text>"}, the path ${PATH_EXAMPLE}.`);
  onlyKeys(raw, SAVE_FILE_KEYS, 'A file');
  const path = savePathOf(raw.path, 'Each file');
  if (typeof raw.text !== 'string' || raw.text.includes('\0')) throw new Error(`${path} needs "text", its whole contents, with no NUL character: ${SKILL_SAVE_TOOL} saves text files only.`);
  return { path, text: raw.text };
}

function saveListOf(raw: unknown, what: string): unknown[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > SKILL_FILES_MAX) throw new Error(`${what} must be a list of at most ${String(SKILL_FILES_MAX)} items.`);
  return raw;
}

const textBytes = (files: readonly SkillSaveFile[]): number => files.reduce((sum, file) => sum + Buffer.byteLength(file.text, 'utf8'), 0);

export function skillSaveRequestOf(raw: unknown): SkillSaveRequest {
  const input = isRecord(raw) ? raw : {};
  onlyKeys(input, SAVE_KEYS, SKILL_SAVE_TOOL);
  if (typeof input.name !== 'string' || !SKILL_NAME.test(input.name)) throw new Error(`${SKILL_SAVE_TOOL} needs "name", the skill's name: 1 to ${String(SKILL_NAME_MAX)} lowercase letters, digits and dashes, starting with a letter or a digit.`);
  const files = saveListOf(input.files, 'files').map(saveFileOf);
  const remove = saveListOf(input.remove, 'remove').map((path) => savePathOf(path, 'remove'));
  if (files.length === 0 && remove.length === 0) throw new Error('Nothing to save: give "files" to write, or paths to drop in "remove".');
  const both = files.find((file) => remove.includes(file.path));
  if (both !== undefined) throw new Error(`${both.path} is in both files and remove. Keep it in one of them.`);
  if (textBytes(files) > SKILL_SAVE_TEXT_MAX) throw new Error(`One ${SKILL_SAVE_TOOL} call carries at most ${String(SKILL_SAVE_TEXT_MAX / 1024 / 1024)} MiB of text. Save the other files in another call: files you do not list are kept.`);
  return { name: input.name, files, remove, ...skillRevisionOf(input.revision) };
}
