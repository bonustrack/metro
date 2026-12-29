import { reportReasonOf, type ReportReason } from '@metro-labs/core/chat-report';
import { newId, parseId } from '@metro-labs/core/ids';
import { isRecord } from '@metro-labs/core/is-record';
import { log } from '@metro-labs/core/log';
import { openSecret, sealSecret } from '@metro-labs/connectors/secrets';
import { ApiError } from '@metro-labs/http/api-error';
import { insertReport, newestReports, removeReport, type ReportRow } from '../db/chat-reports.js';
import { messageOf } from '../db/chats.js';
import type { Database } from '../db/client.js';
import { messageView } from './model.js';
import { openChat, type Caller, type ChatsDeps } from './read.js';

const REPORT_TEXT_MAX = 100_000;
const REPORTS_SHOWN = 200;

export interface ReportsDeps {
  db: () => Database;
  seal: () => Buffer | null;
}

interface ReportView {
  id: string;
  reason: ReportReason;
  text: string | null;
  at: number;
}

const sealedAs = (id: string): string => `report/${id}`;

export async function reportReply(deps: ChatsDeps, caller: Caller, rawChat: string, rawMessage: string, body: unknown): Promise<{ reported: true }> {
  const { row, keys } = await openChat(deps, caller, rawChat);
  const reason = reportReasonOf(isRecord(body) ? body.reason : undefined);
  if (reason === null) throw new ApiError('reason must be offensive, sexual, dangerous or other', 400);
  const id = parseId(rawMessage);
  const message = id === null ? null : await messageOf(deps.db(), row.id, id);
  if (message?.role !== 'assistant') throw new ApiError('no such reply', 404);
  const parts = messageView(keys, row.owner, message).reply?.parts ?? [];
  const text = parts.flatMap((part) => (part.type === 'text' && part.note !== true && part.text.trim() !== '' ? [part.text.trim()] : [])).join('\n\n');
  if (text === '') throw new ApiError('This reply has no text to report.', 400);
  const report = newId();
  const sealed = sealSecret(keys.seal, row.owner, sealedAs(report), text.slice(0, REPORT_TEXT_MAX), 'chat');
  const made = await insertReport(deps.db(), { id: report, owner: row.owner, chat: row.id, message: message.id, userId: caller.session.userId, reason, body: sealed, at: deps.now() });
  if (made) log.info({ report, reason }, 'chats: a reply was reported');
  return { reported: true };
}

function textOf(seal: Buffer, row: ReportRow): string | null {
  try {
    const text = openSecret(seal, row.owner, sealedAs(row.id), row.body, 'chat');
    return typeof text === 'string' ? text : null;
  } catch {
    log.warn({ report: row.id }, 'chats: a reported reply could not be opened');
    return null;
  }
}

export async function listReports(deps: ReportsDeps): Promise<{ reports: ReportView[] }> {
  const seal = deps.seal();
  if (seal === null) throw new ApiError('Reports are not set up on this server: METRO_CONNECTORS_KEY is unset.', 503);
  const rows = await newestReports(deps.db(), REPORTS_SHOWN);
  return { reports: rows.map((row) => ({ id: row.id, reason: row.reason, text: textOf(seal, row), at: row.at })) };
}

export async function closeReport(deps: ReportsDeps, id: string): Promise<{ removed: true }> {
  if (!(await removeReport(deps.db(), id))) throw new ApiError('no such report', 404);
  return { removed: true };
}
