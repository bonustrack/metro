import type { ChatAgentsEvent } from '@metro-labs/core/chat-agents';
import { startsWorker } from '@metro-labs/core/chat-workers';
import { approvalFields } from '@metro-labs/core/approval-fields';
import { WORKER_ID_RE, type ApprovalPart, type ApprovalState, type ChatPart, type ToolPart } from '@metro-labs/core/chat';
import type { Chat, ChatMessage, ChatPerson } from '@metro-labs/client/api/chats';
import { isRecord } from '@metro-labs/client/read';
import { tagsClauses } from './chat-tags.js';
import { shownText } from './chat-link-text.js';

const SUMMARY_MAX = 120;
const SUMMARY_KEYS = ['command', 'file_path', 'path', 'url', 'pattern', 'query', 'description', 'prompt', 'tool', 'text', 'name'];

export const toolLabel = (name: string): string => name.replace(/^mcp__(?:metro|chat)__/, '').replace(/^mcp__/, '');

export function parsedInput(input: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(input);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

export const oneLine = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > SUMMARY_MAX ? `${line.slice(0, SUMMARY_MAX - 1)}…` : line;
};

export function toolSummary(input: string): string {
  const value = parsedInput(input);
  if (value === null) return '';
  const key = SUMMARY_KEYS.find((k) => typeof value[k] === 'string' && value[k] !== '');
  return oneLine(key === undefined ? '' : String(value[key]));
}

const SUBAGENT_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);

export const isSubagent = (name: string): boolean => SUBAGENT_TOOLS.has(name) || startsWorker(name);

const API_MESSAGE = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/;

const OLD_CLAUDE_CODE = /Claude Code (\d+\.\d+\.\d+) does not support this model; version (\d+\.\d+\.\d+) or newer is required/;

export function errorWords(error: string): string {
  const old = OLD_CLAUDE_CODE.exec(error);
  if (old !== null) return `This model needs Claude Code ${old[2]} or newer, and this agent's server runs ${old[1]}. Pick another model under the message box until the server is updated.`;
  const quoted = API_MESSAGE.exec(error)?.[1];
  if (quoted === undefined) return error;
  try {
    const message: unknown = JSON.parse(`"${quoted}"`);
    return typeof message === 'string' && message.trim() !== '' ? message.replace(/^metro gateway: /, '') : error;
  } catch {
    return error;
  }
}

function repeatsError(text: string, error: string): boolean {
  const said = text.trim();
  const clipped = error.endsWith('…') ? error.slice(0, -1).trim() : null;
  return said === error.trim() || (clipped !== null && clipped !== '' && said.startsWith(clipped));
}

export const withoutError = (parts: readonly ChatPart[], error: string | null): readonly ChatPart[] => (error === null ? parts : parts.filter((part) => part.type !== 'text' || !repeatsError(part.text, error)));

const LAUNCH_NOTE = 'Async agent launched successfully.';

const HANDBACK_HEAD = '[Subagent hand-back]';
const REPORT_MARK = 'The report follows:';
const AGENT_LINE = /\nagentId: (\S+) \(use SendMessage/;
const USAGE_LINE = /\n<usage>subagent_tokens: (\d+)/;

export interface Handback {
  report: string;
  worker: string | null;
  tokens: number | null;
}

function unindented(text: string): string {
  const lines = text.replace(/^\n+|\s+$/g, '').split('\n');
  const depth = Math.min(...lines.filter((line) => line.trim() !== '').map((line) => line.length - line.trimStart().length));
  return Number.isFinite(depth) ? lines.map((line) => line.slice(depth)).join('\n') : '';
}

const firstGroup = (re: RegExp, text: string): string => re.exec(text)?.[1] ?? '';

const cutAt = (re: RegExp, text: string): number => re.exec(text)?.index ?? text.length;

function counted(digits: string): number | null {
  const count = Number(digits);
  return Number.isSafeInteger(count) && count > 0 ? count : null;
}

export function handback(result: string): Handback | null {
  const from = result.startsWith(HANDBACK_HEAD) ? result.indexOf(REPORT_MARK) : -1;
  if (from < 0) return null;
  const body = result.slice(from + REPORT_MARK.length);
  const worker = firstGroup(AGENT_LINE, body);
  const report = unindented(body.slice(0, Math.min(cutAt(AGENT_LINE, body), cutAt(USAGE_LINE, body))));
  return { report, worker: WORKER_ID_RE.test(worker) ? worker : null, tokens: counted(firstGroup(USAGE_LINE, body)) };
}

function handedBack(part: ToolPart, back: Handback): ToolPart {
  const worker = part.worker ?? back.worker ?? undefined;
  const tokens = part.tokens ?? back.tokens ?? undefined;
  return { ...part, result: back.report, ...(worker === undefined ? {} : { worker }), ...(tokens === undefined ? {} : { tokens }) };
}

export function workerPart(part: ToolPart): ToolPart {
  if (!isSubagent(part.name) || part.result === null) return part;
  if (part.result.startsWith(LAUNCH_NOTE)) return { ...part, result: null, ok: null };
  const back = handback(part.result);
  return back === null ? part : handedBack(part, back);
}

export interface NoteSpan {
  text: string;
  bold: boolean;
}

export function noteSpans(note: string | undefined): NoteSpan[] {
  const pieces = (note ?? '').replace(/`/g, '').replace(/\s+/g, ' ').trim().split('**');
  const closed = pieces.length % 2 === 1;
  const spans = pieces.flatMap((text, at) => (text === '' ? [] : [{ text, bold: at % 2 === 1 && (closed || at < pieces.length - 1) }]));
  return spans.some((span) => span.text.trim() !== '') ? spans : [];
}

export interface SubagentRow {
  title: string;
  line: string;
  note: NoteSpan[];
}

export const stepWords = (steps: number | undefined): string => (steps === undefined ? '' : `${String(steps)} ${steps === 1 ? 'step' : 'steps'}`);

type Progress = Pick<ToolPart, 'steps' | 'now' | 'thought'>;

function liveWords(part: Progress): string {
  const note = noteSpans(part.thought).map((span) => span.text).join('');
  return oneLine(note === '' ? (part.now ?? '') : note);
}

export function progressLine(part: Progress): string {
  const line = [stepWords(part.steps), liveWords(part)].filter((piece) => piece !== '').join(' · ');
  return line === '' ? 'Starting' : line;
}

function liveLine(part: Progress): Pick<SubagentRow, 'line' | 'note'> {
  const note = noteSpans(part.thought);
  return { line: note.length === 0 ? progressLine(part) : stepWords(part.steps), note };
}

export function subagentRow(part: Pick<ToolPart, 'name' | 'input' | 'result'> & Progress, live: boolean): SubagentRow | null {
  if (!isSubagent(part.name)) return null;
  const described = parsedInput(part.input)?.description;
  const title = typeof described === 'string' ? oneLine(described) : '';
  return { title: title === '' ? 'Subagent' : title, ...(live && part.result === null ? liveLine(part) : { line: '', note: [] }) };
}

export function prettyInput(input: string): string {
  const value = parsedInput(input);
  return value === null ? input : JSON.stringify(value, null, 2);
}

export interface CallField {
  label: string;
  value: string;
}

export function callFields(input: string): CallField[] {
  const value = parsedInput(input);
  if (value === null) return input.trim() === '' ? [] : [{ label: 'input', value: input }];
  return approvalFields(value).map(({ key, text }) => ({ label: key, value: text }));
}

export function sharedWords(chat: Pick<Chat, 'shared' | 'members' | 'createdBy'>, me: string): string {
  if (chat.shared === 'organization') return 'Everyone in the organization';
  const others = new Set([chat.createdBy, ...chat.members].filter((id) => id !== '' && id !== me)).size;
  if (others === 0) return 'Only you';
  return others === 1 ? 'You and 1 person' : `You and ${String(others)} people`;
}


export const personOf = (people: readonly ChatPerson[], id: string | null): ChatPerson | undefined => (id === null ? undefined : people.find((p) => p.id === id));

const NAMES_SHOWN = 3;

export function namesWords(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length > NAMES_SHOWN) return `${names.slice(0, NAMES_SHOWN - 1).join(', ')} and ${String(names.length - NAMES_SHOWN + 1)} others`;
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;
}

function namedPeople(ids: readonly string[], people: readonly ChatPerson[], me: string | null): string {
  const names = ids.map((id) => {
    if (id === me) return 'you';
    const person = personOf(people, id);
    return person?.name ?? person?.email ?? 'someone';
  });
  return namesWords(names);
}

const PUBLIC_WORDS = { on: 'made the chat public: anyone with the link can read it', off: 'switched the public link off' } as const;

const clause = (verb: string, names: string, tail = ''): string[] => (names === '' ? [] : [`${verb} ${names}${tail}`]);

const roleNames = (names: readonly string[]): string => (names.length === 0 ? '' : `the ${names.length === 1 ? 'role' : 'roles'} ${namesWords(names)}`);

function sharedClause(event: { shared: 'private' | 'organization'; access?: 'read' }): string {
  if (event.shared === 'private') return 'made the chat private';
  return event.access === 'read' ? 'let everyone in the organization read the chat' : 'opened the chat to everyone in the organization';
}

const agentClauses = (event: ChatAgentsEvent): string[] => (event.kind === 'stopped' ? ['stopped every agent'] : [...clause('added', namesWords(event.added)), ...clause('removed', namesWords(event.removed))]);

function eventClauses(event: NonNullable<ChatMessage['event']>, people: readonly ChatPerson[], me: string | null): string[] {
  const named = (ids: readonly string[]): string => namedPeople(ids, people, me);
  if (event.kind === 'renamed') return [`renamed the chat to “${event.title}”`];
  if (event.kind === 'members') return [...clause('added', named(event.added)), ...clause('removed', named(event.removed))];
  if (event.kind === 'tags') return tagsClauses(event);
  if (event.kind === 'wrote') return [`wrote to ${shownText(event.to)}`];
  if (event.kind === 'public') return [PUBLIC_WORDS[event.on ? 'on' : 'off']];
  if (event.kind === 'access') return [...clause('set', named(event.readers), ' to read only'), ...clause('let', named(event.writers), ' write')];
  if (event.kind === 'roles') return [...clause('let', roleNames(event.writers), ' write'), ...clause('let', roleNames(event.readers), ' read'), ...clause('removed', roleNames(event.removed))];
  return event.kind === 'shared' ? [sharedClause(event)] : agentClauses(event);
}

export function eventWords(event: ChatMessage['event'], people: readonly ChatPerson[], me: string | null): string {
  const clauses = event === null ? [] : eventClauses(event, people, me);
  return clauses.length === 0 ? 'changed the chat' : clauses.join(' • ');
}


const AGO_STEPS: readonly (readonly [number, string])[] = [[60, 's'], [60, 'm'], [24, 'h'], [30, 'd'], [12, 'mo']];

export function shortAgo(at: number, now = Date.now()): string {
  let left = Math.max(0, Math.floor((now - at) / 1000));
  for (const [size, unit] of AGO_STEPS) {
    if (left < size) return `${String(left)}${unit}`;
    left = Math.floor(left / size);
  }
  return `${String(left)}y`;
}

export const timeOf = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

export const sameDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString();

const SHORT_DAY: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' };

export const dayTimeOf = (at: number, near: number): string => (sameDay(at, near) ? timeOf(at) : `${new Date(at).toLocaleDateString([], SHORT_DAY)}, ${timeOf(at)}`);

export function dayWords(at: number, now = Date.now()): string {
  if (sameDay(at, now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameDay(at, yesterday.getTime())) return 'Yesterday';
  const day = new Date(at);
  const year = day.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' as const };
  return day.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', ...year });
}

export function tookWords(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${String(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)}m ${String(seconds % 60)}s`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${String(hours)}h ${String(minutes % 60)}m` : `${String(Math.floor(hours / 24))}d ${String(hours % 24)}h`;
}

export const replyText = (parts: readonly ChatPart[]): string =>
  parts.flatMap((part) => (part.type === 'text' && part.note !== true && part.notice !== true && part.text.trim() !== '' ? [part.text.trim()] : [])).join('\n\n');

const WEB_ADDRESS = /^https?:\/\/\S+$/i;

export function imageLink(src: string, alt: string): { text: string; href: string | null } {
  const href = WEB_ADDRESS.test(src.trim()) ? src.trim() : null;
  const label = alt.replace(/\s+/g, ' ').trim();
  return { text: label === '' ? (href ?? 'An image') : label, href };
}

export function decidedWords(allow: boolean, goOnFailure: string | null): string {
  if (!allow) return 'Denied.';
  return goOnFailure === null ? 'Approved.' : `Approved. The message asking the agent to go on was not sent (${goOnFailure}), so tell it to go on.`;
}

export interface SentAnswer {
  state: ApprovalState;
  allow: boolean;
}

const APPROVAL_WORDS = { allowed: 'Approved.', denied: 'Denied.' } as const;

export function approvalAnswer(part: Pick<ApprovalPart, 'state'>, live: boolean, settled: boolean, sent: SentAnswer | null): { buttons: boolean; words: string } {
  if (sent !== null && sent.state === part.state) return { buttons: false, words: sent.allow ? 'Approved.' : 'Denied.' };
  if (part.state !== 'waiting') return { buttons: false, words: APPROVAL_WORDS[part.state] };
  if (live) return { buttons: true, words: '' };
  return { buttons: false, words: settled ? 'No answer was given.' : 'Waiting for an answer.' };
}
