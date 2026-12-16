import type { ChatPart, ToolPart } from '@metro-labs/core/chat';
import { connectorCall, waitingApprovals } from './chat-connectors.js';
import { isSubagent, toolLabel } from './chat-words.js';

export type ReplyItem = { kind: 'part'; part: ChatPart; at: number } | { kind: 'run'; steps: ToolPart[]; at: number };

const folds = (part: ChatPart): part is ToolPart => part.type === 'tool' && !isSubagent(part.name) && waitingApprovals(part.name, part.result).length === 0;

const blank = (part: ChatPart): boolean => part.type === 'text' && part.text.trim() === '';

export function replyItems(parts: readonly ChatPart[]): ReplyItem[] {
  const items: ReplyItem[] = [];
  parts.forEach((part, at) => {
    if (blank(part)) return;
    const last = items.at(-1);
    if (!folds(part)) items.push({ kind: 'part', part, at });
    else if (last?.kind === 'run') last.steps.push(part);
    else items.push({ kind: 'run', steps: [part], at });
  });
  return items.map((item) => {
    const [only] = item.kind === 'run' ? item.steps : [];
    return item.kind === 'run' && item.steps.length === 1 && only !== undefined ? { kind: 'part', part: only, at: item.at } : item;
  });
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
};

export type ConnectorNames = (key: string) => string;

function kindOf(part: Pick<ToolPart, 'name' | 'input'>, nameOf: ConnectorNames): StepKind {
  const known = Object.hasOwn(KINDS, part.name) ? KINDS[part.name] : undefined;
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
