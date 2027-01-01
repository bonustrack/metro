import type { ChatPart, ToolPart } from '@metro-labs/core/chat';
import { OWN_CHAT } from '@metro-labs/core/chat-sessions';
import { connectorCall, waitingApprovals } from './chat-connectors.js';
import { isSubagent, parsedInput, toolLabel } from './chat-words.js';

type NotePart = Extract<ChatPart, { type: 'text' }>;

export interface RunEntry {
  part: ToolPart | NotePart;
  at: number;
}

export type ReplyItem = { kind: 'part'; part: ChatPart; at: number } | { kind: 'run'; steps: ToolPart[]; entries: RunEntry[]; at: number };

const folds = (part: ChatPart): part is ToolPart => part.type === 'tool' && !isSubagent(part.name) && waitingApprovals(part.name, part.result).length === 0;

const isNote = (part: ChatPart): part is NotePart => part.type === 'text' && part.note === true;

const blank = (part: ChatPart): boolean => part.type === 'text' && part.text.trim() === '';

const entryOf = (part: ChatPart): ToolPart | NotePart | null => (folds(part) || isNote(part) ? part : null);

const stepsOf = (entries: readonly RunEntry[]): ToolPart[] => entries.flatMap(({ part }) => (part.type === 'tool' ? [part] : []));

function settled(item: ReplyItem): ReplyItem[] {
  if (item.kind === 'part') return [item];
  const steps = stepsOf(item.entries);
  return steps.length === 0 ? item.entries.map(({ part, at }) => ({ kind: 'part', part, at })) : [{ ...item, steps }];
}

export function replyItems(parts: readonly ChatPart[]): ReplyItem[] {
  const items: ReplyItem[] = [];
  parts.forEach((part, at) => {
    if (blank(part)) return;
    const entry = entryOf(part);
    const last = items.at(-1);
    if (entry === null) items.push({ kind: 'part', part, at });
    else if (last?.kind === 'run') last.entries.push({ part: entry, at });
    else items.push({ kind: 'run', steps: [], entries: [{ part: entry, at }], at });
  });
  return items.flatMap(settled);
}

export function latestNote(parts: readonly ChatPart[]): number | null {
  const last = parts.flatMap((part, at) => (part.type === 'text' && !blank(part) ? [{ part, at }] : [])).at(-1);
  return last !== undefined && isNote(last.part) ? last.at : null;
}

interface StepKind {
  verb: string;
  counted: (count: number) => string;
}

const times = (did: string): StepKind => ({ verb: did, counted: (count) => `${did} ${String(count)} ${count === 1 ? 'time' : 'times'}` });
const things = (did: string, thing: string): StepKind => ({ verb: did, counted: (count) => `${did} ${String(count)} ${thing}${count === 1 ? '' : 's'}` });

const RAN = things('ran', 'command');
const EDITED = things('edited', 'file');
const SEARCHED = times('searched the files');
const LOOKED_UP = times('looked up tools');

const SESSION_READ = 'mcp__metro__session_read';
const OPENED = things('opened', 'shared file');
const READ_BACK = times('read back in this chat');

const KINDS: Readonly<Record<string, StepKind>> = {
  Bash: RAN,
  BashOutput: RAN,
  Read: things('read', 'file'),
  Write: things('wrote', 'file'),
  Edit: EDITED,
  MultiEdit: EDITED,
  NotebookEdit: EDITED,
  Grep: SEARCHED,
  Glob: SEARCHED,
  WebSearch: times('searched the web'),
  WebFetch: things('opened', 'page'),
  ToolSearch: LOOKED_UP,
  mcp__metro__tool_search: LOOKED_UP,
  mcp__metro__skill: things('loaded', 'skill'),
  mcp__metro__browser: times('used the browser'),
  mcp__metro__phone_browser: times('used the phone browser'),
  mcp__metro__chat_notes: times('used the shared notes'),
  mcp__metro__session_list: times('listed the chats'),
  [SESSION_READ]: things('read', 'other chat'),
  mcp__metro__session_send: times('wrote to another chat'),
};

export type ConnectorNames = (key: string) => string;

function ownRead(part: Pick<ToolPart, 'name' | 'input'>): StepKind | null {
  const input = part.name === SESSION_READ ? parsedInput(part.input) : null;
  if (input?.chat !== OWN_CHAT) return null;
  return input.file === undefined ? READ_BACK : OPENED;
}

function kindOf(part: Pick<ToolPart, 'name' | 'input'>, nameOf: ConnectorNames): StepKind {
  const known = ownRead(part) ?? (Object.hasOwn(KINDS, part.name) ? KINDS[part.name] : undefined);
  if (known !== undefined) return known;
  const call = connectorCall(part.name, part.input);
  return times(`used ${call === null ? toolLabel(part.name) : nameOf(call.key)}`);
}

const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

export const stepVerb = (part: Pick<ToolPart, 'name'>): string => {
  const known = Object.hasOwn(KINDS, part.name) ? KINDS[part.name] : undefined;
  return known === undefined ? toolLabel(part.name) : capital(known.verb);
};

export function runWords(steps: readonly Pick<ToolPart, 'name' | 'input'>[], nameOf: ConnectorNames): string {
  const counts = new Map<string, { kind: StepKind; count: number }>();
  for (const step of steps) {
    const kind = kindOf(step, nameOf);
    counts.set(kind.verb, { kind, count: (counts.get(kind.verb)?.count ?? 0) + 1 });
  }
  return capital([...counts.values()].map(({ kind, count }) => kind.counted(count)).join(', '));
}

export function failedWords(steps: readonly Pick<ToolPart, 'ok'>[]): string | null {
  const failed = steps.filter((step) => step.ok === false).length;
  return failed === 0 ? null : `${String(failed)} failed`;
}

export const namesConnector = (steps: readonly Pick<ToolPart, 'name' | 'input'>[]): boolean => steps.some((step) => connectorCall(step.name, step.input) !== null);

export const currentStep = <T extends Pick<ToolPart, 'ok'>>(steps: readonly T[], live: boolean): T | undefined => (live ? [...steps].reverse().find((step) => step.ok === null) : undefined);

export function shownEntries(entries: readonly RunEntry[], open: boolean, live: boolean, note: number | null): readonly RunEntry[] {
  if (open) return entries;
  const current = currentStep(stepsOf(entries), live);
  return entries.filter((entry) => entry.part === current || (live && entry.at === note));
}
