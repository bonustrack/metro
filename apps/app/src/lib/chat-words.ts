import { approvalFields } from '@metro-labs/core/approval-fields';
import type { ApprovalPart, ApprovalState, ChatPart, ToolPart } from '@metro-labs/core/chat';
import type { Chat, ChatMessage, ChatPerson } from '@metro-labs/client/api/chats';
import { isRecord } from '@metro-labs/client/read';

const SUMMARY_MAX = 120;
const SUMMARY_KEYS = ['command', 'file_path', 'path', 'url', 'pattern', 'query', 'description', 'prompt', 'tool', 'text'];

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

export const isSubagent = (name: string): boolean => SUBAGENT_TOOLS.has(name);

const LAUNCH_NOTE = 'Async agent launched successfully.';

export const workerPart = (part: ToolPart): ToolPart =>
  isSubagent(part.name) && part.result?.startsWith(LAUNCH_NOTE) === true ? { ...part, result: null, ok: null } : part;

export interface SubagentRow {
  title: string;
  line: string;
}

export const stepWords = (steps: number | undefined): string => (steps === undefined ? '' : `${String(steps)} ${steps === 1 ? 'step' : 'steps'}`);

export function progressLine(part: Pick<ToolPart, 'steps' | 'now'>): string {
  const line = [stepWords(part.steps), oneLine(part.now ?? '')].filter((piece) => piece !== '').join(' · ');
  return line === '' ? 'Starting' : line;
}

export function subagentRow(part: Pick<ToolPart, 'name' | 'input' | 'result' | 'steps' | 'now'>, live: boolean): SubagentRow | null {
  if (!isSubagent(part.name)) return null;
  const described = parsedInput(part.input)?.description;
  const title = typeof described === 'string' ? oneLine(described) : '';
  return { title: title === '' ? 'Subagent' : title, line: live && part.result === null ? progressLine(part) : '' };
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

function eventAuthor(message: Pick<ChatMessage, 'author'>, people: readonly ChatPerson[], me: string | null, agent: string): string {
  if (message.author === null) return agent;
  if (message.author === me) return 'You';
  const person = personOf(people, message.author);
  return person?.name ?? person?.email ?? 'Someone';
}

export function eventWords(message: Pick<ChatMessage, 'author' | 'event'>, people: readonly ChatPerson[], me: string | null, agent: string): string {
  const who = eventAuthor(message, people, me, agent);
  return message.event === null ? `${who} changed the chat.` : `${who} renamed the chat to “${message.event.title}”.`;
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
  parts.flatMap((part) => (part.type === 'text' && part.text.trim() !== '' ? [part.text.trim()] : [])).join('\n\n');

export function greetingOf(now: Date, name: string | null): string {
  const hour = now.getHours();
  const part = hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 18 ? 'Good afternoon' : 'Good evening';
  const first = name?.trim().split(/\s+/)[0] ?? '';
  return first === '' ? part : `${part}, ${first}`;
}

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
