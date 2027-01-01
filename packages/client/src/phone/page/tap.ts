import type { PageSpot } from './calls.js';
import { clean, deepest, isEditable, isField, isSecret, nameOf, plain, roleOf, secretFrame, textOf, up } from './dom.js';
import { tellFocus } from './focus.js';
import { pause } from './settle.js';
import { elementOf, named, PageError, type PageState } from './state.js';

export type Spot = Omit<PageSpot, 'atX' | 'atY'>;

export const PEOPLE = 'Ask the person to tap Take over and do this step themselves.';
const button = (el: Element): boolean => ['button', 'menuitem', 'clickable'].includes(roleOf(el) || 'clickable');

function boxOf(el: Element): DOMRect {
  const box = [...el.getClientRects()].find(({ width, height }) => width > 1 && height > 1);
  if (box !== undefined) return box;
  const label = el instanceof HTMLInputElement ? el.labels?.[0] : undefined;
  const other = label?.getClientRects()[0];
  if (other === undefined) throw new PageError('That element has no visible place on the page. Take a snapshot.');
  return other;
}

const holds = (outer: Element, hit: Element | null): boolean => up(hit, (one) => one === outer) !== null;
const belongs = (el: Element, hit: Element | null): boolean =>
  hit !== null && (holds(el, hit) || holds(hit, el) && hit.contains(el) && roleOf(hit) === '' && hit.childElementCount === 1 || (el instanceof HTMLInputElement && [...(el.labels ?? [])].some((label) => holds(label, hit))));

function freePoint(el: Element): { x: number; y: number } | null {
  const { left, top, width, height } = boxOf(el);
  for (const [dx, dy] of [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.2], [0.5, 0.8]] as const) {
    const [x, y] = [left + width * dx, top + height * dy];
    if (belongs(el, deepest(x, y))) return { x, y };
  }
  return null;
}

export const paymentForm = (el: Element): boolean => {
  const form = el.closest('form');
  return form !== null && [...form.querySelectorAll('input,iframe')].some((one) => /(^|\s)cc-/.test(one.getAttribute('autocomplete') ?? '') || (one instanceof HTMLIFrameElement && secretFrame(one)) || (isSecret(one) && /card|carte|karte|tarjeta|cvv|cvc/.test(plain(`${nameOf(one)} ${one.id} ${one.getAttribute('name') ?? ''}`))));
};

function refuse(state: PageState, el: Element): void {
  const role = roleOf(el);
  if (el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true') throw new PageError(`${named(state, el)} is disabled now. Something else on the page may need to be filled first.`);
  if (role === 'select') throw new PageError(`${named(state, el)} is a dropdown. Use set with one of its options.`);
  if (['date', 'time', 'month', 'week', 'datetime-local', 'color', 'slider'].includes(role) && el instanceof HTMLInputElement) throw new PageError(`${named(state, el)} is a ${role} field. Use set with its value.`);
  if (role === 'file') throw new PageError(`The phone browser cannot choose files. ${PEOPLE}`);
}

const realLink = (el: Element): boolean => el instanceof HTMLAnchorElement && !/^(#|javascript:|$)/.test(el.getAttribute('href') ?? '');

function spotOf(state: PageState, el: Element, x: number, y: number): Spot {
  if (el instanceof HTMLIFrameElement) {
    if (secretFrame(el)) throw new PageError(`That is a payment or sign-in frame. ${PEOPLE}`);
    return { x, y, frame: true, name: 'a frame from another page', label: '', final: false, payment: false, script: false };
  }
  const target = up(el, (one) => roleOf(one) !== '') ?? el;
  refuse(state, target);
  const text = isField(target) || isEditable(target);
  const acts = !text && !realLink(target);
  const submits = target.matches('form button:not([type]),form [type=submit],form [type=image]');
  return { x, y, frame: false, name: named(state, target), label: acts ? nameOf(target, 60) : '', final: acts && button(target), payment: submits && paymentForm(target), script: text };
}

export async function target(state: PageState, ref: string): Promise<Spot> {
  const el = elementOf(state, ref);
  refuse(state, el);
  await reveal(el);
  const free = freePoint(el);
  if (free !== null) return spotOf(state, el, free.x, free.y);
  const { left, top, width, height } = boxOf(el);
  const over = deepest(left + width / 2, top + height / 2);
  const cover = over === null ? null : up(over, (one) => roleOf(one) !== '' || one.matches('dialog,[role=dialog],[role=alertdialog]')) ?? over;
  throw new PageError(cover === null ? `${named(state, el)} is outside the visible page.` : `${named(state, el)} is covered by ${named(state, cover)} "${clean(textOf(cover), 80)}". Close or answer that first.`);
}

export function targetAt(state: PageState, x: number, y: number, since: number): Spot {
  const hit = deepest(x, y);
  if (hit === null) throw new PageError('That point is outside the visible page.');
  if (up(hit, (one) => (state.scrolled.get(one) ?? 0) > since) !== null) throw new PageError('That part of the page scrolled since the screenshot. Take a new one.');
  return spotOf(state, hit, x, y);
}

export async function reveal(el: Element): Promise<void> {
  const { top, bottom, left, right } = el.getBoundingClientRect();
  if (top >= 60 && bottom <= innerHeight - 60 && left >= 0 && right <= innerWidth) return;
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  await pause(60);
}

const init = (x: number, y: number, down: boolean): MouseEventInit & PointerEventInit => ({
  bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y, detail: 1,
  button: 0, buttons: down ? 1 : 0, pointerId: 1, pointerType: 'touch', isPrimary: true, width: 1, height: 1, pressure: down ? 0.5 : 0,
});

function touchEvent(el: Element, type: string, x: number, y: number): boolean {
  if (typeof TouchEvent === 'undefined' || typeof Touch === 'undefined') return true;
  const touch = new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
  const touches = type === 'touchend' ? [] : [touch];
  return el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, composed: true, touches, targetTouches: touches, changedTouches: [touch] }));
}

const pointer = (el: Element, type: string, x: number, y: number, down: boolean): boolean => el.dispatchEvent(new PointerEvent(type, init(x, y, down)));
const mouse = (el: Element, type: string, x: number, y: number, down: boolean): boolean => el.dispatchEvent(new MouseEvent(type, init(x, y, down)));

function focusAt(el: Element): void {
  const near = up(el, (one) => one instanceof HTMLElement && (one.tabIndex >= 0 || isEditable(one)));
  if (near instanceof HTMLElement) near.focus({ preventScroll: true });
  else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

export async function click(state: PageState, x: number, y: number, hold: number): Promise<void> {
  const el = deepest(x, y);
  if (el === null) throw new PageError('That point is outside the visible page.');
  for (const type of ['pointerover', 'pointerenter', 'pointerdown']) pointer(el, type, x, y, type === 'pointerdown');
  const start = touchEvent(el, 'touchstart', x, y);
  if (hold > 0) {
    await pause(hold);
    mouse(el, 'contextmenu', x, y, false);
  }
  pointer(el, 'pointerup', x, y, false);
  if (!touchEvent(el, 'touchend', x, y) || !start || hold > 0) return;
  mouse(el, 'mouseover', x, y, false);
  mouse(el, 'mousemove', x, y, false);
  if (mouse(el, 'mousedown', x, y, true)) focusAt(el);
  tellFocus(state);
  mouse(el, 'mouseup', x, y, false);
  mouse(el, 'click', x, y, false);
}

export async function drag(x: number, y: number, toX: number, toY: number): Promise<void> {
  const el = deepest(x, y);
  if (el === null) throw new PageError('That point is outside the visible page.');
  pointer(el, 'pointerdown', x, y, true);
  touchEvent(el, 'touchstart', x, y);
  mouse(el, 'mousedown', x, y, true);
  for (let i = 1; i <= 10; i += 1) {
    const [px, py] = [x + ((toX - x) * i) / 10, y + ((toY - y) * i) / 10];
    await pause(16);
    const over = deepest(px, py) ?? el;
    pointer(over, 'pointermove', px, py, true);
    touchEvent(el, 'touchmove', px, py);
    mouse(over, 'mousemove', px, py, true);
  }
  const over = deepest(toX, toY) ?? el;
  pointer(over, 'pointerup', toX, toY, false);
  touchEvent(el, 'touchend', toX, toY);
  mouse(over, 'mouseup', toX, toY, false);
}

