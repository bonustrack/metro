import { clip, TOOL_TEXT_MAX } from '@metro-labs/core/chat';
import { sharedBy, type SharedFile } from '@metro-labs/core/chat-tools';
import { inputText, resultText } from '@metro-labs/core/chat-worker';
import { isRecord } from '@metro-labs/core/is-record';
import type { Reply } from './chat-reply.js';

const METRO_SERVER = 'metro';
const WEB_SEARCH = 'WebSearch';

interface ItemTool {
  id: string;
  name: string;
  input: string;
  result: string | null;
  ok: boolean | null;
  metro: boolean;
  shared: SharedFile | null;
}

type Item = Record<string, unknown>;

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

const snake = (name: string): string => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

const COLLAB_NAMES: Readonly<Record<string, string>> = { wait: 'wait_agent', spawnAgent: 'spawn_agent' };

const ended = (status: unknown): boolean => status === 'completed' || status === 'failed' || status === 'interrupted';

function mcpResult(item: Item): string | null {
  if (isRecord(item.error) && typeof item.error.message === 'string') return clip(item.error.message, TOOL_TEXT_MAX);
  return isRecord(item.result) ? resultText(item.result.content) : '';
}

function mcpTool(item: Item, id: string): ItemTool {
  const server = text(item.server) ?? METRO_SERVER;
  const tool = text(item.tool) ?? 'tool';
  const done = ended(item.status);
  const result = done ? mcpResult(item) : null;
  const ok = done ? item.status === 'completed' && !isRecord(item.error) : null;
  const shared = server === METRO_SERVER && ok === true ? sharedBy(tool, item.arguments, ok, result ?? '') : null;
  return { id, name: `mcp__${server}__${tool}`, input: inputText(item.arguments), result, ok, metro: server === METRO_SERVER, shared };
}

function searchResult(item: Item): string {
  const found = Array.isArray(item.results) ? item.results.length : 0;
  return found === 0 ? 'Searched.' : `${String(found)} results.`;
}

function searchTool(item: Item, id: string, done: boolean): ItemTool {
  const query = text(item.query) ?? (isRecord(item.action) ? text(item.action.query) : null);
  return { id, name: WEB_SEARCH, input: inputText(query === null ? undefined : { query }), result: done ? searchResult(item) : null, ok: done ? true : null, metro: false, shared: null };
}

function agentsText(item: Item): string {
  const states = isRecord(item.agentsStates) ? Object.values(item.agentsStates) : [];
  const said = states.map((state) => (isRecord(state) ? (text(state.message) ?? text(state.status)) : null)).filter((line): line is string => line !== null);
  return clip(said.join('\n\n'), TOOL_TEXT_MAX);
}

function collabTool(item: Item, id: string): ItemTool {
  const tool = text(item.tool) ?? 'agent';
  const done = ended(item.status);
  const input = { ...(text(item.prompt) === null ? {} : { prompt: item.prompt }), ...(text(item.model) === null ? {} : { model: item.model }) };
  return { id, name: COLLAB_NAMES[tool] ?? snake(tool), input: inputText(input), result: done ? agentsText(item) : null, ok: done ? item.status === 'completed' : null, metro: false, shared: null };
}

export function toolOf(item: Item, done: boolean): ItemTool | null {
  const id = text(item.id);
  if (id === null) return null;
  if (item.type === 'mcpToolCall') return mcpTool(item, id);
  if (item.type === 'webSearch') return searchTool(item, id, done);
  return item.type === 'collabAgentToolCall' ? collabTool(item, id) : null;
}

export interface ItemHost {
  replyFor(): Reply;
  called(id: string): void;
  share(reply: Reply, file: SharedFile): void;
}

const itemOf = (params: Record<string, unknown>): Item | null => (isRecord(params.item) ? params.item : null);

export class CodexItems {
  private readonly shown = new Map<string, Reply>();
  private readonly texts = new Map<string, { reply: Reply; index: number }>();
  private next = 0;

  constructor(private readonly host: ItemHost) {}

  started(params: Record<string, unknown>): void {
    const item = itemOf(params);
    const tool = item === null ? null : toolOf(item, false);
    if (tool === null) return;
    const reply = this.host.replyFor();
    reply.worked = true;
    this.shown.set(tool.id, reply);
    reply.parts.toolStarted(tool.id, tool.name, tool.input);
    if (tool.metro) this.host.called(tool.id);
  }

  completed(params: Record<string, unknown>, main: boolean): void {
    const item = itemOf(params);
    if (item === null) return;
    if (main && item.type === 'agentMessage') this.said(item);
    const tool = toolOf(item, true);
    if (tool !== null) this.toolDone(tool);
  }

  delta(params: Record<string, unknown>): void {
    const item = typeof params.itemId === 'string' ? params.itemId : null;
    const delta = typeof params.delta === 'string' ? params.delta : '';
    if (item === null || delta === '') return;
    const open = this.textOf(item);
    open.reply.parts.textDelta(open.index, delta);
  }

  private textOf(item: string): { reply: Reply; index: number } {
    const known = this.texts.get(item);
    if (known !== undefined && !known.reply.ended) return known;
    const made = { reply: this.host.replyFor(), index: this.next };
    this.next += 1;
    this.texts.set(item, made);
    made.reply.parts.textStart(made.index);
    return made;
  }

  private said(item: Item): void {
    const id = text(item.id);
    const known = id === null ? undefined : this.texts.get(id);
    if (id !== null) this.texts.delete(id);
    if (known !== undefined && !known.reply.ended) known.reply.parts.textStop(known.index);
    else if (known === undefined && typeof item.text === 'string') this.host.replyFor().parts.textWhole(item.text);
  }

  private toolDone(tool: ItemTool): void {
    const kept = this.shown.get(tool.id);
    this.shown.delete(tool.id);
    const reply = kept !== undefined && !kept.ended ? kept : this.host.replyFor();
    if (reply.parts.tool(tool.id) === null) reply.parts.toolStarted(tool.id, tool.name, tool.input);
    const found = reply.parts.tool(tool.id);
    if (found !== null) reply.parts.put(found.n, { ...found.part, input: tool.input === '' ? found.part.input : tool.input, result: tool.result, ok: tool.ok });
    if (tool.shared !== null) this.host.share(reply, tool.shared);
  }
}
