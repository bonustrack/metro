import { above, clean, isEditable, isSecret, kids, nameOf, roleOf, shown, SKIPPED, squeezed, styleOf, textOf } from './dom.js';
import { PageError, refOf, type PageState } from './state.js';

type Mode = 'all' | 'interactive' | 'read';

interface Token {
  el: Element;
  role: string;
  text: string;
}

export interface Line {
  text: string;
  el: Element;
  fixed: boolean;
  tokens: Token[];
}

const NESTED = 'a[href],button,input,select,textarea,[role=button],[role=checkbox]';
const INLINE = new Set(['link', 'button', 'clickable']);
const NODES_MAX = 15_000;
const VALUE_MAX = 100;
const SIDE = new Set(['NAV', 'FOOTER', 'ASIDE', 'BUTTON', 'SELECT', 'TEXTAREA', 'INPUT']);

function optionsOf(el: HTMLSelectElement, whole: boolean): string {
  const max = whole ? 4000 : 160;
  let out = '';
  const names = [...el.options].map((one) => clean(one.text, 80)).filter(Boolean);
  for (const [i, name] of names.entries()) {
    if (out.length + name.length > max) return `${out} | … ${String(names.length - i)} more`;
    out += i === 0 ? name : ` | ${name}`;
  }
  return out;
}

const valueText = (el: Element): string | null => {
  if (el instanceof HTMLInputElement) return ['checkbox', 'radio', 'button', 'file'].includes(roleOf(el)) ? null : el.value;
  if (el instanceof HTMLTextAreaElement) return el.value;
  return isEditable(el) ? textOf(el, 4000) : null;
};

function valueOf(el: Element, whole: boolean): string {
  if (isSecret(el)) return ` secret, ${(valueText(el) ?? '').trim() === '' ? 'empty' : 'filled'}, only the person may fill it`;
  if (el instanceof HTMLSelectElement) return ` value="${clean(el.selectedOptions[0]?.text ?? '', VALUE_MAX)}" options: ${optionsOf(el, whole)}`;
  const value = valueText(el);
  return value === null ? '' : ` value="${clean(value, whole ? 4000 : VALUE_MAX)}"`;
}

const FLAGS: [string, string, string][] = [
  ['aria-expanded', 'true', 'expanded'], ['aria-expanded', 'false', 'collapsed'], ['aria-selected', 'true', 'selected'], ['aria-pressed', 'true', 'pressed'],
  ['aria-current', 'page', 'current'], ['aria-invalid', 'true', 'invalid'], ['aria-disabled', 'true', 'disabled'], ['aria-checked', 'true', 'checked'], ['aria-checked', 'false', 'not checked'],
];

const RULES: [string, string][] = [
  [':disabled', 'disabled'], ['[type=checkbox]:checked,[type=radio]:checked', 'checked'], ['[type=checkbox]:not(:checked),[type=radio]:not(:checked)', 'not checked'],
  ['details[open]>summary', 'expanded'], ['details:not([open])>summary', 'collapsed'], [':required', 'required'],
];

function stateOf(el: Element): string[] {
  const given = FLAGS.filter(([name, value]) => el.getAttribute(name) === value).map(([, , word]) => word);
  return [...new Set([...given, ...RULES.filter(([selector]) => el.matches(selector)).map(([, word]) => word)])];
}

function linkOf(el: Element): string {
  if (!(el instanceof HTMLAnchorElement) || el.getAttribute('href')?.startsWith('#') === true) return '';
  const { origin, pathname, host, protocol } = el;
  if (protocol !== 'http:' && protocol !== 'https:') return ` to ${protocol}`;
  return ` to ${clean(origin === location.origin ? pathname : host, 60)}`;
}

function tokenOf(state: PageState, el: Element, whole = false): string {
  const role = roleOf(el) || 'clickable';
  const flags = stateOf(el).map((flag) => ` ${flag}`).join('');
  return `[${refOf(state, el)} ${role} "${nameOf(el)}"${valueOf(el, whole)}${flags}${linkOf(el)}]`;
}

const headingOf = (el: Element): string => {
  const level = /^H([1-6])$/.exec(el.tagName)?.[1] ?? (el.getAttribute('role') === 'heading' ? el.getAttribute('aria-level') ?? '2' : '');
  return level === '' ? '' : `${'#'.repeat(Math.min(6, Number(level) || 2))} `;
};

const squashed = (el: Element, style: CSSStyleDeclaration): boolean =>
  style.overflow !== 'visible' && !style.display.startsWith('inline') && (el.clientHeight <= 1 || el.clientWidth <= 1);

const pointer = (el: Element, style: CSSStyleDeclaration): boolean => {
  const parent = above(el);
  return style.cursor === 'pointer' && parent !== null && styleOf(parent).cursor !== 'pointer' && el.closest('a[href],button,label') === null;
};

const closed = (el: Element): boolean => el.tagName.includes('-') && el.shadowRoot === null && el.childNodes.length === 0;

function unread(el: Element, size: string): string {
  if (el instanceof HTMLIFrameElement) return `frame "${clean(el.title || el.name, 60)}" from ${clean(el.src.split(/[?#]/)[0] ?? '', 80) || 'this page'}, ${size}: its content cannot be read here, use a screenshot and tap by x, y`;
  if (el instanceof HTMLCanvasElement) return `canvas ${size}: use a screenshot and tap by x, y`;
  if (el instanceof HTMLImageElement) return el.alt.trim() === '' ? '' : `image: ${clean(el.alt, 120)}`;
  return closed(el) ? `${el.tagName.toLowerCase()} ${size}: its content cannot be read here, use a screenshot` : '';
}

const prefixOf = (el: Element): string => headingOf(el) || (el.tagName === 'LI' ? '- ' : '');
const isBlock = ({ display }: CSSStyleDeclaration): boolean => !display.startsWith('inline') && display !== 'contents';

class Outline {
  readonly lines: Line[] = [];
  private buffer = '';
  private tokens: Token[] = [];
  private prefix = '';
  private at: Element | null = null;
  private left = NODES_MAX;

  constructor(private readonly state: PageState, private readonly mode: Mode) {}

  get cut(): boolean {
    return this.left <= 0;
  }

  flush(fixed: boolean): void {
    const text = this.buffer.replace(/ +/g, ' ').trim();
    if (text !== '' && this.at !== null) this.lines.push({ text: `${this.prefix}${text}`, el: this.at, fixed, tokens: this.tokens });
    if (text !== '') this.prefix = '';
    this.buffer = '';
    this.tokens = [];
    this.at = null;
  }

  private add(text: string, el: Element): void {
    this.at ??= el;
    this.buffer += text;
  }

  private say(text: string, el: Element): void {
    const left = (this.mode === 'read' ? 8000 : 600) - this.buffer.length;
    if (left > 0) this.add(text.length > left ? `${text.slice(0, left)}… ` : text, el);
  }

  private token(el: Element, role: string, text: string, fixed: boolean): void {
    const alone = this.mode === 'interactive' || !INLINE.has(role) || this.buffer.length > 200;
    if (alone) this.flush(fixed);
    this.add(` ${text} `, el);
    this.tokens.push({ el, role, text });
    if (alone) this.flush(fixed);
  }

  private control(el: Element, role: string, fixed: boolean): void {
    if (this.mode === 'read') {
      if (role === 'link') this.say(` ${squeezed(textOf(el, 4000))} `, el);
      return;
    }
    this.token(el, role, tokenOf(this.state, el), fixed);
    if (el.childElementCount > 0) el.querySelectorAll(NESTED).forEach((inner) => { if (shown(inner)) this.control(inner, roleOf(inner), fixed); });
  }

  private opaque(el: Element): boolean {
    const { width, height } = el.getBoundingClientRect();
    const note = width < 24 || height < 24 ? '' : unread(el, `${String(Math.round(width))}x${String(Math.round(height))}`);
    if (note !== '') this.add(` (${note}) `, el);
    return ['IFRAME', 'CANVAS', 'IMG', 'VIDEO', 'svg'].includes(el.tagName);
  }

  private clickable(el: Element, fixed: boolean): boolean {
    const leaf = el.querySelector(NESTED) === null && textOf(el).trim().length <= 120;
    this.token(el, 'clickable', leaf ? tokenOf(this.state, el) : `[${refOf(this.state, el)} clickable]`, fixed);
    return leaf;
  }

  private inside(el: Element, style: CSSStyleDeclaration, fixed: boolean): void {
    const own = roleOf(el);
    if (own !== '' && own !== 'canvas') { this.control(el, own, fixed); return; }
    if (this.mode !== 'read' && pointer(el, style) && this.clickable(el, fixed)) return;
    if (this.mode !== 'interactive' && this.opaque(el)) return;
    if (el.shadowRoot !== null) this.state.watch(el.shadowRoot);
    for (const kid of kids(el)) this.visit(kid, fixed);
  }

  private text(node: Text): void {
    const parent = above(node);
    if (this.mode === 'interactive' || parent === null || node.data.trim() === '' && this.buffer === '') return;
    if (this.mode !== 'read' && (parent.closest('label')?.control ?? null) !== null) return;
    this.say(squeezed(node.data), parent);
  }

  private element(el: Element, style: CSSStyleDeclaration, fixed: boolean): void {
    if (el.tagName === 'BR') { this.flush(fixed); return; }
    const cell = ['TD', 'TH'].includes(el.tagName);
    if (cell && this.buffer.trim() !== '') this.add(' | ', el);
    const block = !cell && isBlock(style);
    if (block) this.flush(fixed);
    this.prefix = prefixOf(el) || this.prefix;
    this.inside(el, style, fixed);
    if (!block) return;
    this.flush(fixed);
    if (prefixOf(el) !== '') this.prefix = '';
  }

  visit(node: Node, fixed: boolean): void {
    if (this.left <= 0) return;
    this.left -= 1;
    if (node instanceof Text) this.text(node);
    if (!(node instanceof Element) || SKIPPED.has(node.tagName) || (this.mode === 'read' && SIDE.has(node.tagName))) return;
    const style = styleOf(node);
    if (shown(node, style) && !squashed(node, style)) this.element(node, style, fixed || ['fixed', 'sticky'].includes(style.position));
  }
}

export function outlineOf(state: PageState, mode: Mode, root: Element = document.body): { lines: Line[]; cut: boolean } {
  const outline = new Outline(state, mode);
  if (!shown(root)) throw new PageError('That part of the page is hidden now. Take a snapshot.');
  if (roleOf(root) !== '') return { lines: [{ text: tokenOf(state, root, true), el: root, fixed: false, tokens: [] }, ...(root.childElementCount > 0 ? inner(outline, root) : [])], cut: outline.cut };
  outline.visit(root, false);
  outline.flush(false);
  return { lines: outline.lines, cut: outline.cut };
}

function inner(outline: Outline, root: Element): Line[] {
  if (root instanceof HTMLSelectElement) return [];
  for (const kid of kids(root)) outline.visit(kid, false);
  outline.flush(false);
  return outline.lines;
}

const passed = ({ el, fixed }: Line): boolean => !fixed && el.getBoundingClientRect().bottom <= 0;
export const highest = (lines: Line[]): Line | undefined => lines.find((line) => !line.fixed && !passed(line));
export const lowest = (lines: Line[]): Line | undefined => lines.findLast((line) => !line.fixed && !passed(line) && line.el.getBoundingClientRect().top < innerHeight);

const sizeOf = (lines: Line[]): number => lines.reduce((sum, { text }) => sum + text.length + 1, 0);

export function windowed({ lines, cut }: { lines: Line[]; cut: boolean }, max: number): string {
  const more = cut ? ' The page is very large, so its end was not read.' : '';
  const show = (some: Line[]): string => some.map(({ text }) => text).join('\n');
  if (sizeOf(lines) <= max) return (show(lines) || '(nothing readable is on the page)') + more;
  const first = Math.max(0, lines.findIndex((line) => !line.fixed && !passed(line)));
  let size = 0;
  const some = lines.slice(first).filter(({ text }) => (size += text.length + 1) < max);
  const below = lines.length - first - some.length;
  const stuck = lines.slice(0, first).filter(({ fixed }) => fixed);
  const above = first - stuck.length;
  const parts = [...(above > 0 ? [`${String(above)} lines above this`] : []), ...(below > 0 ? [`${String(below)} lines below`] : [])];
  return `${show([...stuck.slice(0, 15), ...some])}\n(Truncated: ${parts.join(' and ')} left out. Scroll and look again, use find, or snapshot one ref.)${more}`;
}

const refsIn = (line: string): string[] => [...line.matchAll(/\[(e\d+) /g)].map(([, ref]) => ref ?? '');

export function changes(old: string[], now: string[], max: number): string | null {
  const count = new Map<string, number>();
  for (const line of old) count.set(line, (count.get(line) ?? 0) + 1);
  const added = now.filter((line) => {
    const left = count.get(line) ?? 0;
    if (left > 0) count.set(line, left - 1);
    return left === 0;
  });
  const updated = new Set(added.flatMap(refsIn));
  const known = new Set(old.flatMap(refsIn));
  const removed = old.filter((line) => {
    const left = count.get(line) ?? 0;
    if (left > 0) count.set(line, left - 1);
    return left > 0 && !refsIn(line).some((ref) => updated.has(ref));
  });
  if (added.length > Math.max(12, now.length * 0.6)) return null;
  const out = [...added.map((line) => `${refsIn(line).some((ref) => known.has(ref)) ? '~' : '+'} ${line}`), ...removed.map((line) => `- ${clean(line, 80)}`)].join('\n');
  return out.length > max ? null : out;
}
