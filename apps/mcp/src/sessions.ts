import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { sessionIdOf } from '@metro-labs/core/session-paths';
import { cap, type Block, type TranscriptEntry } from '@metro-labs/core/transcript';
import { MEMORY_WRITER_META } from '@metro-labs/http/mcp-server-protocol';
import type { AgentKeyRow } from '@metro-labs/connectors/db/agent-keys';
import { activeSessions, readChunksUpTo, sessionFileAt, type ActiveSession } from '@metro-labs/connectors/db/session-reads';
import { entriesBefore, type ChunkAt, type PlacedEntry } from '@metro-labs/connectors/session-reading';
import { openChunk, openTitle } from '@metro-labs/connectors/session-seal';
import type { McpDeps } from './deps.js';
import { sizeText } from './memory-text.js';
import { errorResult, textBlock, type ToolResult } from './tool-result.js';

const LIST_MAX = 200;
const PAGE_ENTRIES = 50;
const PAGE_CHARS = 50_000;
const ENTRY_CHARS = 4_000;
const INPUT_CHARS = 300;
const RESULT_CHARS = 600;

type Ask = { action: 'list'; since: number } | { action: 'read'; session: string; before: number };

class NotSavedYet extends Error {}

const ROUTINE_ONLY = 'Error: only the daily memory routine reads sessions.';

function listAsk(input: Record<string, unknown>): Ask | string {
  const since = typeof input.since === 'string' ? Date.parse(input.since) : Number.NaN;
  return Number.isFinite(since) ? { action: 'list', since } : 'Error: since must be a time like 2026-12-12T03:00:00Z.';
}

function readAsk(input: Record<string, unknown>): Ask | string {
  const session = sessionIdOf(input.session);
  const before = input.before ?? Number.MAX_SAFE_INTEGER;
  if (session === null) return 'Error: session must be a session id that list answered.';
  return typeof before === 'number' && Number.isSafeInteger(before) && before >= 0 ? { action: 'read', session, before } : 'Error: before must be the number a read answered.';
}

function askOf(args: unknown): Ask | string {
  const input = isRecord(args) ? args : {};
  if (input.action === 'list') return listAsk(input);
  return input.action === 'read' ? readAsk(input) : 'Error: action must be list or read.';
}

const iso = (at: number | null): string => (at === null ? 'unknown' : new Date(at).toISOString());

function listedOf(deps: McpDeps, agent: string, row: ActiveSession): Record<string, unknown> {
  return { session: row.session, kind: row.kind, title: row.title === null ? null : openTitle(deps.key, agent, row.id, row.title), lastAt: iso(row.lastAt), startedAt: iso(row.startedAt), bytes: row.size };
}

async function listSessions(deps: McpDeps, identity: AgentKeyRow, since: number): Promise<ToolResult> {
  const rows = await activeSessions(deps.db(), identity.owner, identity.agent, since, LIST_MAX);
  const sessions = rows.map((row) => listedOf(deps, identity.agent, row));
  log.info({ agent: identity.agent, sessions: sessions.length }, 'mcp: the memory routine listed its sessions');
  const head =
    sessions.length === 0
      ? `No session was active since ${iso(since)}.`
      : `${String(sessions.length)} sessions active since ${iso(since)}, most recent first. Read one with action read and its session id.${sessions.length === LIST_MAX ? ` Only the ${String(LIST_MAX)} most recent are listed.` : ''}`;
  const lines = sessions.map((s) => `- ${String(s.session)} (${String(s.kind)}): ${s.title === null ? 'untitled' : JSON.stringify(s.title)}, last active ${String(s.lastAt)}, started ${String(s.startedAt)}, ${sizeText(Number(s.bytes))}`);
  return { content: [textBlock([head, ...lines].join('\n'))], structuredContent: { since: iso(since), sessions } };
}

const labelOf = (entry: TranscriptEntry): string => (entry.role === 'user' && entry.blocks.every((block) => block.kind === 'tool_result') ? 'tool' : entry.role);

function blockText(block: Block): string {
  if (block.kind === 'text') return block.text;
  if (block.kind === 'tool_use') return `[tool ${block.name}] ${cap(block.input, INPUT_CHARS)}`;
  if (block.kind === 'tool_result') return `[${block.isError ? 'tool error' : 'tool result'}] ${cap(block.text, RESULT_CHARS)}`;
  return block.kind === 'image' ? '[image]' : '';
}

function entryText(entry: TranscriptEntry): string {
  const body = entry.blocks.map(blockText).filter((text) => text !== '').join('\n');
  return body === '' ? '' : cap(`[${entry.at ?? 'no time'}] ${labelOf(entry)}: ${body}`, ENTRY_CHARS);
}

interface Page {
  texts: string[];
  before: number | null;
}

function pageOf(found: PlacedEntry[], from: number): Page {
  const texts: string[] = [];
  let used = 0;
  let kept = 0;
  for (const placed of found.slice(-PAGE_ENTRIES).reverse()) {
    const text = entryText(placed.entry);
    if (texts.length > 0 && used + text.length > PAGE_CHARS) break;
    if (text !== '') texts.unshift(text);
    used += text.length;
    kept += 1;
  }
  const cursor = kept === found.length ? from : (found[found.length - kept]?.start ?? from);
  return { texts, before: cursor > 0 ? cursor : null };
}

function chunksOf(deps: McpDeps, agent: string, row: string): ChunkAt {
  return async (from, to) => {
    const rows = await readChunksUpTo(deps.db(), row, from, to);
    if (rows.length !== to - from + 1) throw new NotSavedYet();
    return rows.map((chunk) => openChunk(deps.key, agent, row, chunk.seq, chunk.body));
  };
}

async function pageAt(chunkAt: ChunkAt, size: number, before: number): Promise<Page | null> {
  try {
    const { found, from } = await entriesBefore(chunkAt, size, before);
    return pageOf(found, from);
  } catch (err) {
    if (err instanceof NotSavedYet) return null;
    throw err;
  }
}

async function readSession(deps: McpDeps, identity: AgentKeyRow, session: string, before: number): Promise<ToolResult> {
  const row = await sessionFileAt(deps.db(), identity.agent, `${session}.jsonl`);
  if (row?.owner !== identity.owner || row.deletedAt !== null) return errorResult(`Error: this agent has no session ${session} in Metro.`);
  const page = await pageAt(chunksOf(deps, identity.agent, row.id), row.size, before);
  if (page === null) return errorResult('Error: this part of the session is still being saved to Metro. Read the other sessions first, then try it again.');
  log.debug({ agent: identity.agent, entries: page.texts.length }, 'mcp: the memory routine read a session');
  const body = page.texts.length === 0 ? 'No messages in this part of the session.' : page.texts.join('\n\n');
  const next = page.before === null ? 'This is the start of the session.' : `Older messages: read again with "before": ${String(page.before)}.`;
  return { content: [textBlock(`Session ${session}, oldest first:\n\n${body}\n\n${next}`)], structuredContent: { session, before: page.before } };
}

export async function runSessionsTool(deps: McpDeps, identity: AgentKeyRow, params: Record<string, unknown>): Promise<ToolResult> {
  const meta = isRecord(params._meta) ? params._meta : {};
  if (meta[MEMORY_WRITER_META] !== 'routine') return errorResult(ROUTINE_ONLY);
  const ask = askOf(params.arguments);
  if (typeof ask === 'string') return errorResult(ask);
  return ask.action === 'list' ? listSessions(deps, identity, ask.since) : readSession(deps, identity, ask.session, ask.before);
}
