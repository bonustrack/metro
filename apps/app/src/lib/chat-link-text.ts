import { chatLinkSpans, chatOfUrl, withChatLinks } from '@metro-labs/core/chat-links';
import type { Inserted, SkillQuery, Span } from './skill-menu.js';

interface Piece extends Span {
  wire: string;
  shown: string;
  link: boolean;
}

interface Edit {
  from: number;
  to: number;
  added: string;
}

const TRIGGER = /(^|\s)#(\S*)$/;

const tokenOf = (title: string): string => `#${title}`;

export const shownText = (wire: string): string => withChatLinks(wire, ({ title }) => tokenOf(title));

function piecesOf(wire: string): Piece[] {
  const pieces: Piece[] = [];
  let read = 0;
  let at = 0;
  const add = (raw: string, shown: string, link: boolean): void => {
    if (raw !== '') pieces.push({ wire: raw, shown, link, start: at, end: at + shown.length });
    at += shown.length;
    read += raw.length;
  };
  for (const span of chatLinkSpans(wire)) {
    add(wire.slice(read, span.start), wire.slice(read, span.start), false);
    add(wire.slice(span.start, span.end), tokenOf(span.title), true);
  }
  add(wire.slice(read), wire.slice(read), false);
  return pieces;
}

function sameStart(a: string, b: string, max: number): number {
  let n = 0;
  while (n < max && a[n] === b[n]) n += 1;
  return n;
}

function sameEnd(a: string, b: string, max: number): number {
  let n = 0;
  while (n < max && a[a.length - 1 - n] === b[b.length - 1 - n]) n += 1;
  return n;
}

function editsOf(before: string, after: string): Edit[] {
  const most = Math.min(before.length, after.length);
  const head = sameStart(before, after, most);
  const tail = sameEnd(before, after, most);
  const edit = (start: number, end: number): Edit => ({ from: start, to: before.length - end, added: after.slice(start, after.length - end) });
  return [edit(head, Math.min(tail, most - head)), edit(Math.min(head, most - tail), tail)];
}

const cuts = (piece: Piece, edit: Edit): boolean => piece.link && piece.start < Math.max(edit.to, edit.from + 1) && piece.end > edit.from && !(edit.from === edit.to && piece.start === edit.from);

export function editedText(wire: string, next: string): string {
  const pieces = piecesOf(wire);
  const edits = editsOf(shownText(wire), next);
  const edit = edits.find((one) => !pieces.some((piece) => cuts(piece, one))) ?? edits[0];
  if (edit === undefined) return next;
  const kept = pieces.map((piece) => (cuts(piece, edit) ? { ...piece, wire: piece.shown, link: false } : piece));
  const before = kept.map((piece) => (piece.end <= edit.from ? piece.wire : piece.start >= edit.from ? '' : piece.wire.slice(0, edit.from - piece.start)));
  const after = kept.map((piece) => (piece.start >= edit.to ? piece.wire : piece.end <= edit.to ? '' : piece.wire.slice(edit.to - piece.start)));
  return before.join('') + edit.added + after.join('');
}

export const linkStarts = (wire: string): number[] => piecesOf(wire).flatMap((piece) => (piece.link ? [piece.start] : []));

export function chatQuery(shown: string, caret: number, starts: readonly number[] = []): SkillQuery | null {
  const at = Math.min(Math.max(caret, 0), shown.length);
  const typed = TRIGGER.exec(shown.slice(0, at))?.[2];
  if (typed === undefined) return null;
  const start = at - typed.length - 1;
  return starts.includes(start) ? null : { range: { start, end: at }, typed };
}

export function insertChatLink(shown: string, range: Span, link: string): Inserted {
  const head = shown.slice(0, range.start);
  const tail = shown.slice(range.end);
  const rest = `${tail.startsWith(' ') ? '' : ' '}${tail}`;
  const visible = `${head}${shownText(link)}`;
  return { text: `${head}${link}${rest}`, shown: `${visible}${rest}`, caret: visible.length + 1 };
}

export const linkedChat = (href: string, words: string): string | null => (words.startsWith('#') ? chatOfUrl(href) : null);
