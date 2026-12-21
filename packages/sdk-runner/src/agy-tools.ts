import { sharedBy, type SharedFile } from '@metro-labs/core/chat-tools';
import { resultText } from '@metro-labs/core/chat-worker';
import { isRecord } from '@metro-labs/core/is-record';
import { METRO_SERVER } from './tool-proxy.js';

type Fields = Record<string, unknown>;

export const MCP_TOOL = 'call_mcp_tool';
export const IMAGE_TOOL = 'generate_image';
const SEARCH_TOOL = 'search_web';
const PURE_TOOLS: ReadonlySet<string> = new Set([SEARCH_TOOL, IMAGE_TOOL]);
const SHOWN_AS: Readonly<Record<string, string>> = { [SEARCH_TOOL]: 'WebSearch' };
const ENDED: ReadonlySet<string> = new Set(['completed', 'failed']);

export interface AgyTool {
  id: string;
  own: string;
  name: string;
  input: unknown;
  args: Fields;
  ended: boolean;
  ok: boolean;
  result: string;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const argsOf = (update: Fields): Fields => (isRecord(update.rawInput) ? update.rawInput : isRecord(update.args) ? update.args : {});

function contentText(update: Fields): string {
  const blocks = Array.isArray(update.content) ? update.content.filter(isRecord).map((item) => (item.type === 'content' ? item.content : item)) : [];
  const said = resultText(blocks);
  return said !== '' ? said : resultText(text(update.rawOutput));
}

function shownName(own: string, args: Fields): string {
  if (own !== MCP_TOOL) return SHOWN_AS[own] ?? own;
  return `mcp__${text(args.ServerName) || 'mcp'}__${text(args.ToolName) || 'tool'}`;
}

function knownArgs(update: Fields, known: AgyTool | undefined): Fields {
  const given = argsOf(update);
  return Object.keys(given).length > 0 || known === undefined ? given : known.args;
}

export function agyToolOf(update: Fields, known?: AgyTool): AgyTool | null {
  const id = text(update.toolCallId);
  if (id === '') return null;
  const own = text(update.name) || (known?.own ?? '') || text(update.title) || 'tool';
  const args = knownArgs(update, known);
  const status = text(update.status);
  const ended = ENDED.has(status);
  return { id, own, name: shownName(own, args), input: own === MCP_TOOL ? args.Arguments : args, args, ended, ok: status === 'completed', result: ended ? contentText(update) : '' };
}

export function sharedByCall(call: AgyTool, before: AgyTool | undefined): SharedFile | null {
  if (!call.ended || before?.ended === true || call.own !== MCP_TOOL || call.args.ServerName !== METRO_SERVER) return null;
  return sharedBy(text(call.args.ToolName), call.input, call.ok, call.result);
}

export function allowedCall(call: unknown): boolean {
  if (!isRecord(call)) return false;
  const own = text(call.name);
  if (own === MCP_TOOL) return argsOf(call).ServerName === METRO_SERVER;
  return PURE_TOOLS.has(own);
}

export const calledTool = (call: unknown): string => (isRecord(call) ? text(call.name) || text(call.title) || 'unknown' : 'unknown');

export function permissionAnswer(params: Fields): Fields {
  const options = Array.isArray(params.options) ? params.options.filter(isRecord) : [];
  const kind = allowedCall(params.toolCall) ? 'allow_once' : 'reject_once';
  const option = options.find((item) => item.kind === kind && typeof item.optionId === 'string');
  return option === undefined ? { outcome: { outcome: 'cancelled' } } : { outcome: { outcome: 'selected', optionId: option.optionId } };
}
