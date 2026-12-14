import { isRecord } from '../read.js';
import { builtInDaemon } from '../auth/daemon.js';
import { callRaw, JSON_HEADERS } from './client.js';
import { orgCall, orgInit } from './org-connectors.js';
import { list, toEntry, toSession, toToolCall, type ClaudeSession, type ToolCall, type TranscriptEntry } from './claude.js';

export interface AgentSessions {
  saving: boolean;
  sessions: ClaudeSession[];
}

export interface SessionPage {
  entries: TranscriptEntry[];
  before: number | null;
  size: number;
}

const sessionsBase = (agent: string): string => `${builtInDaemon()}/api/agents/${encodeURIComponent(agent)}/sessions`;
const unexpected = (): Error => new Error('Metro returned an unexpected response.');

export async function fetchAgentSessions(agent: string): Promise<AgentSessions> {
  const body = await orgCall({ method: 'GET', base: sessionsBase(agent) });
  if (!isRecord(body)) throw unexpected();
  return { saving: body.saving === true, sessions: list(body.sessions, toSession) };
}

export async function fetchSessionPage(agent: string, session: string, before: number | null): Promise<SessionPage> {
  const query = before === null ? '' : `?before=${String(before)}`;
  const body = await orgCall({ method: 'GET', base: sessionsBase(agent), path: `/${encodeURIComponent(session)}/transcript${query}` });
  if (!isRecord(body)) throw unexpected();
  return { entries: list(body.entries, toEntry), before: typeof body.before === 'number' ? body.before : null, size: typeof body.size === 'number' ? body.size : 0 };
}

export async function fetchSessionToolCall(agent: string, session: string, toolUse: string): Promise<ToolCall | null> {
  const body = await orgCall({ method: 'GET', base: sessionsBase(agent), path: `/${encodeURIComponent(session)}/tools/${encodeURIComponent(toolUse)}` });
  return isRecord(body) ? toToolCall(body.call) : null;
}

export async function fetchSessionRaw(agent: string, session: string): Promise<string> {
  const res = await callRaw(orgInit({ method: 'GET', base: sessionsBase(agent), path: `/${encodeURIComponent(session)}/raw` }));
  return res.text();
}

export async function deleteAgentSession(agent: string, session: string): Promise<void> {
  await orgCall({ method: 'DELETE', base: sessionsBase(agent), path: `/${encodeURIComponent(session)}` });
}

export interface SessionPiece {
  chunks: { seq: number; data: string }[];
  size?: number;
}

export async function sendSessionPiece(agent: string, session: string, piece: SessionPiece): Promise<string | null> {
  const body = await orgCall({ method: 'POST', base: sessionsBase(agent), path: `/${encodeURIComponent(session)}/import`, headers: JSON_HEADERS, body: JSON.stringify(piece) });
  return isRecord(body) && typeof body.skipped === 'string' ? body.skipped : null;
}
