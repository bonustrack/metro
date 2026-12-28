import type { SkillChoice } from '@metro-labs/client/api/chat-skills';

export interface Span {
  start: number;
  end: number;
}

export interface SkillQuery {
  range: Span;
  typed: string;
}

export type MenuAction = { kind: 'move'; index: number } | { kind: 'pick' } | { kind: 'close' } | { kind: 'hold' };

export type MenuView = { kind: 'loading' } | { kind: 'failed' } | { kind: 'list'; matches: SkillChoice[]; active: number };

export interface Active {
  key: string;
  name: string;
}

export interface Caret {
  at: number;
  text: string;
}

export interface Inserted {
  text: string;
  shown?: string;
  caret: number;
}

const TRIGGER = /(^|\s)\/([^\s/]*)$/;

export const MENU_ROWS = 8;

export function skillQuery(text: string, caret: number): SkillQuery | null {
  const at = Math.min(Math.max(caret, 0), text.length);
  const typed = TRIGGER.exec(text.slice(0, at))?.[2];
  return typed === undefined ? null : { range: { start: at - typed.length - 1, end: at }, typed };
}

export const queryKey = (query: SkillQuery | null): string => (query === null ? '' : `${String(query.range.start)}:${query.typed}`);

export function matchSkills(skills: readonly SkillChoice[], typed: string): SkillChoice[] {
  const wanted = typed.toLowerCase();
  const first = skills.filter((skill) => skill.name.startsWith(wanted));
  return [...first, ...skills.filter((skill) => !skill.name.startsWith(wanted) && skill.name.includes(wanted))];
}

export function insertSkill(text: string, range: Span, name: string): Inserted {
  const head = `${text.slice(0, range.start)}/${name}`;
  const tail = text.slice(range.end);
  return { text: `${head}${tail.startsWith(' ') ? '' : ' '}${tail}`, caret: head.length + 1 };
}

export function activeIndex(matches: readonly SkillChoice[], key: string, active: Active): number {
  if (active.key !== key) return 0;
  return Math.max(0, matches.findIndex((skill) => skill.name === active.name));
}

export const caretIn = (text: string, caret: Caret | null): number => (caret?.text === text ? caret.at : text.length);

export function menuView(list: { data: SkillChoice[] | undefined; error: unknown }, query: SkillQuery, active: Active): MenuView | null {
  if (list.data === undefined) return list.error === null ? { kind: 'loading' } : { kind: 'failed' };
  const matches = matchSkills(list.data, query.typed);
  return matches.length === 0 ? null : { kind: 'list', matches, active: activeIndex(matches, queryKey(query), active) };
}

const STEPS: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

export function menuAction(key: string, shift: boolean, count: number, active: number): MenuAction | null {
  if (key === 'Escape') return { kind: 'close' };
  const step = STEPS[key];
  const picking = (key === 'Enter' && !shift) || key === 'Tab';
  if (step === undefined && !picking) return null;
  if (count === 0) return { kind: 'hold' };
  return step === undefined ? { kind: 'pick' } : { kind: 'move', index: (active + step + count) % count };
}

export function scrollFor(active: number, offset: number, row: number, rows = MENU_ROWS): number | null {
  const top = active * row;
  if (top < offset) return top;
  const bottom = top + row - rows * row;
  return bottom > offset ? bottom : null;
}
