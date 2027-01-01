const CONTROLS = ['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'treeitem'];
const INPUTS: Record<string, string> = {
  checkbox: 'checkbox', radio: 'radio', submit: 'button', button: 'button', reset: 'button', image: 'button', range: 'slider', number: 'number', file: 'file',
  color: 'color', date: 'date', time: 'time', month: 'month', week: 'week', 'datetime-local': 'datetime-local',
};
const TAGS: Record<string, string> = { BUTTON: 'button', SELECT: 'select', TEXTAREA: 'textbox', SUMMARY: 'button', CANVAS: 'canvas' };
export const SKIPPED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'LINK', 'META']);

export type Field = HTMLInputElement | HTMLTextAreaElement;

const attr = (el: Element, name: string): string => el.getAttribute(name) ?? '';
export const squeezed = (text: string): string => text.replace(/\s+/g, ' ').replace(/\[(?=e\d)/g, '(');
export const clean = (text: string, max: number): string => {
  const flat = squeezed(text).trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

export function kids(node: Node): Node[] {
  if (node instanceof HTMLSlotElement && node.assignedNodes().length > 0) return node.assignedNodes({ flatten: true });
  return [...(node instanceof Element && node.shadowRoot !== null ? node.shadowRoot : node).childNodes];
}

export function above(node: Node): Element | null {
  if (node instanceof Element && node.assignedSlot !== null) return node.assignedSlot;
  const parent = node.parentNode;
  if (parent instanceof ShadowRoot) return parent.host;
  return parent instanceof Element ? parent : null;
}

export function up(from: Element | null, test: (el: Element) => boolean): Element | null {
  for (let el = from; el !== null; el = above(el)) if (test(el)) return el;
  return null;
}

export const isField = (el: Element): el is Field =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && INPUTS[el.type] === undefined && el.type !== 'hidden');
export const isEditable = (el: Element): el is HTMLElement => {
  const parent = above(el);
  return el instanceof HTMLElement && el.isContentEditable && !(parent instanceof HTMLElement && parent.isContentEditable);
};

function nativeRole(el: Element): string {
  if (el instanceof HTMLInputElement) return el.type === 'hidden' ? '' : INPUTS[el.type] ?? 'textbox';
  if (el instanceof HTMLAnchorElement) return el.hasAttribute('href') ? 'link' : '';
  return TAGS[el.tagName] ?? (isEditable(el) ? 'textbox' : '');
}

export function roleOf(el: Element): string {
  const native = nativeRole(el);
  const given = attr(el, 'role').split(' ')[0] ?? '';
  return native !== '' && native !== 'button' && native !== 'link' ? native : CONTROLS.includes(given) ? given : native;
}

export function styleOf(el: Element): CSSStyleDeclaration {
  return getComputedStyle(el);
}

export function shown(el: Element, style = styleOf(el)): boolean {
  if (style.display === 'contents') return true;
  if (style.display === 'none' || style.visibility !== 'visible' || el.hasAttribute('inert')) return false;
  const seen: unknown = Reflect.get(el, 'checkVisibility');
  return typeof seen !== 'function' || el.checkVisibility({ opacityProperty: roleOf(el) === '', visibilityProperty: false });
}

const unseen = ({ display, visibility }: CSSStyleDeclaration): boolean => display === 'none' || visibility === 'hidden';

export function textOf(node: Node, max = 400): string {
  let out = '';
  const visit = (one: Node): void => {
    if (out.length > max) return;
    if (one instanceof Text) out += one.data;
    if (!(one instanceof Element) || SKIPPED.has(one.tagName) || one instanceof HTMLSelectElement || one instanceof HTMLTextAreaElement) return;
    const style = styleOf(one);
    if (unseen(style)) return;
    if (one instanceof HTMLImageElement) out += ` ${one.alt} `;
    const gap = style.display.startsWith('inline') ? '' : ' ';
    out += gap;
    kids(one).forEach(visit);
    out += gap;
  };
  if (node instanceof Element) kids(node).forEach(visit);
  else visit(node);
  return out;
}

const labelledBy = (el: Element): string => {
  const root = el.getRootNode();
  return attr(el, 'aria-labelledby').split(/\s+/).filter(Boolean).map((id) => {
    const found = root instanceof Document || root instanceof ShadowRoot ? root.getElementById(id) : null;
    return found === null ? '' : textOf(found);
  }).join(' ');
};

const ownText = (el: Element): string => {
  if (el instanceof HTMLInputElement) return roleOf(el) === 'button' ? el.value || el.alt || el.type : '';
  return el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement || isEditable(el) ? '' : textOf(el);
};

export function nameOf(el: Element, max = 120): string {
  const labels = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement ? [...(el.labels ?? [])].map((one) => textOf(one)).join(' ') : '';
  const choices = [labelledBy(el), attr(el, 'aria-label'), labels, ownText(el), attr(el, 'placeholder'), attr(el, 'aria-placeholder'), attr(el, 'title'), attr(el, 'name')];
  return clean(choices.find((text) => text.trim() !== '') ?? '', max);
}

const SECRET_AUTO = /(^|\s)(one-time-code|current-password|new-password|cc-(number|csc|exp|exp-month|exp-year))(\s|$)/;
const SECRET_NAME = /pass(word|code|phrase)|passwor|mot de passe|contrasena|senha|\bpin\b|\b(otp|totp|2fa|mfa|cvv2?|cvc2?|csc)\b|one.?time|(verification|security|sicherheits|bestatigungs|authentication|auth|login|sms|confirmation).?(code|zahl)|code.?(de.?)?(verification|securite|confirmation)|card.?(number|no|num)\b|cardnumber|cc.?(number|num|exp|csc)|numero.?de.?(la.?)?(carte|tarjeta)|kartennummer|(card|cc).?exp|\bmm ?\/ ?(yy|aa|jj)/;
const known = new WeakSet<Element>();
export const plain = (text: string): string => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const split = (text: string): string => text.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');

function oneOfSeveralDigits(el: HTMLInputElement): boolean {
  const near = above(el)?.parentElement ?? above(el);
  return el.maxLength === 1 && near !== null && near.querySelectorAll('input[maxlength="1"]').length >= 4;
}

export function isSecret(el: Element): boolean {
  if (known.has(el)) return true;
  if (!isField(el) && !isEditable(el) && !(el instanceof HTMLSelectElement)) return false;
  const words = plain([attr(el, 'name'), el.id, attr(el, 'data-testid')].map(split).concat(nameOf(el), attr(el, 'placeholder')).join(' | '));
  const secret = (el instanceof HTMLInputElement && (el.type === 'password' || oneOfSeveralDigits(el))) || SECRET_AUTO.test(attr(el, 'autocomplete')) || SECRET_NAME.test(words);
  if (secret) known.add(el);
  return secret;
}

const SECRET_FRAME = /stripe|braintree|adyen|paypal|checkout|payment|card|billing|3d.?s|login|sign.?in|auth|captcha|password/i;
export const secretFrame = (el: Element): boolean => el instanceof HTMLIFrameElement && SECRET_FRAME.test(`${el.src} ${el.title} ${el.name} ${el.id}`);

export function deepest(x: number, y: number): Element | null {
  let hit = document.elementFromPoint(x, y);
  while (hit?.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint(x, y);
    if (inner === null || inner === hit) break;
    hit = inner;
  }
  return hit;
}
