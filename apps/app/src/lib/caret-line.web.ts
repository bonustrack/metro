import type { CaretEdge } from './caret-line.js';

const MARK = '\u200b';

const COPIED = ['font', 'fontKerning', 'fontFeatureSettings', 'letterSpacing', 'wordSpacing', 'lineHeight', 'textIndent', 'textTransform', 'tabSize', 'direction', 'wordBreak', 'overflowWrap', 'paddingLeft', 'paddingRight'] as const;

function mirrorOf(field: HTMLTextAreaElement): HTMLDivElement {
  const mirror = document.createElement('div');
  const style = getComputedStyle(field);
  for (const name of COPIED) mirror.style[name] = style[name];
  Object.assign(mirror.style, { position: 'fixed', top: '0', left: '0', visibility: 'hidden', boxSizing: 'border-box', whiteSpace: 'pre-wrap', width: `${String(field.clientWidth)}px` });
  return mirror;
}

function addSpan(mirror: HTMLDivElement, text: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.textContent = text;
  mirror.append(span);
  return span;
}

const topOf = (span: HTMLSpanElement): number => span.getClientRects()[0]?.top ?? 0;

export function caretOnLine(field: unknown, edge: CaretEdge): boolean {
  if (!(field instanceof HTMLTextAreaElement)) return false;
  const { value, selectionStart, selectionEnd } = field;
  const caret = edge === 'first' ? selectionStart : selectionEnd;
  if (caret === (edge === 'first' ? 0 : value.length)) return true;
  const mirror = mirrorOf(field);
  const start = addSpan(mirror, value.slice(0, caret));
  const rest = addSpan(mirror, value.slice(caret));
  const end = addSpan(mirror, MARK);
  document.body.append(mirror);
  const at = topOf(caret === value.length ? end : rest);
  const line = topOf(edge === 'first' ? start : end);
  mirror.remove();
  return Math.abs(at - line) < 1;
}
