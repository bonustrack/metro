import { clean, deepest, isEditable, isField, isSecret, nameOf, plain, roleOf, textOf, up, type Field } from './dom.js';
import { pause } from './settle.js';
import { elementOf, named, PageError, type PageState } from './state.js';
import { paymentForm, PEOPLE, reveal, type Spot } from './tap.js';

const event = (el: Element, type: string): boolean => el.dispatchEvent(new Event(type, { bubbles: true, composed: true }));

function write(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string, data?: string): void {
  const base = el instanceof HTMLInputElement ? HTMLInputElement : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLSelectElement;
  Object.getOwnPropertyDescriptor(base.prototype, 'value')?.set?.call(el, value);
  el.dispatchEvent(data === undefined ? new Event('input', { bubbles: true, composed: true }) : new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data }));
  event(el, 'change');
}

function typeInto(el: Field, text: string, clear: boolean): void {
  const old = clear ? '' : el.value;
  const wanted = `${old}${el instanceof HTMLInputElement ? text.replace(/[\r\n]+/g, ' ') : text}`;
  write(el, el.maxLength > 0 ? wanted.slice(0, el.maxLength) : wanted, text);
  if (el instanceof HTMLTextAreaElement || /^(text|search|tel|url|)$/.test(el.type)) el.setSelectionRange(el.value.length, el.value.length);
}

function typeRich(el: HTMLElement, text: string, clear: boolean): void {
  const range = document.createRange();
  range.selectNodeContents(el);
  if (!clear) range.collapse(false);
  getSelection()?.removeAllRanges();
  getSelection()?.addRange(range);
  const before = el.textContent;
  document.execCommand(text === '' ? 'delete' : 'insertText', false, text);
  if (el.textContent !== before || text === '') return;
  if (clear) el.textContent = '';
  el.append(text);
  el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
}

function fieldOf(state: PageState, el: Element): Field | HTMLElement {
  const field = isField(el) || isEditable(el) ? el : el.querySelector('input,textarea,[contenteditable]');
  if (field === null || !(isField(field) || isEditable(field))) throw new PageError(`${named(state, el)} is not a text field.${roleOf(el) === '' ? '' : ' Use click or set.'}`);
  if (isSecret(field)) throw new PageError(`${named(state, field)} is a password, code or card field, and the phone does not let an agent fill it. ${PEOPLE}`);
  if (field.matches(':disabled,:read-only:not([contenteditable])')) throw new PageError(`${named(state, field)} cannot be edited now.`);
  return field;
}

export async function type(state: PageState, ref: string, text: string, clear: boolean): Promise<string> {
  const field = fieldOf(state, elementOf(state, ref));
  await reveal(field);
  field.focus({ preventScroll: true });
  const key = { key: text.slice(-1), bubbles: true, composed: true, cancelable: true };
  field.dispatchEvent(new KeyboardEvent('keydown', key));
  if (isField(field)) typeInto(field, text, clear);
  else typeRich(field, text, clear);
  field.dispatchEvent(new KeyboardEvent('keyup', key));
  const now = isField(field) ? field.value : textOf(field, 4000);
  if (!plain(clean(now, 5000)).includes(plain(clean(text, 5000)))) return `The page changed the text of ${named(state, field)}: it reads "${clean(now, 120)}".`;
  return `Typed into ${named(state, field)}.`;
}

function choose(state: PageState, el: HTMLSelectElement, value: string): void {
  const options = [...el.options];
  const wanted = plain(value.trim());
  const text = (one: HTMLOptionElement): string => plain(clean(one.text, 400));
  const close = options.filter((one) => text(one).includes(wanted));
  const found = options.find((one) => one.value === value) ?? options.find((one) => text(one) === wanted) ?? (close.length === 1 ? close[0] : undefined);
  if (found === undefined || found.disabled) throw new PageError(`${named(state, el)} has no one option for "${clean(value, 80)}". Snapshot its ref to list its options.`);
  write(el, found.value);
  if (el.selectedOptions[0] !== found) { found.selected = true; event(el, 'change'); }
}

const YES = ['true', 'on', 'yes', 'checked', '1'];
const NO = ['false', 'off', 'no', 'unchecked', '0'];

async function toggle(state: PageState, el: Element, value: string): Promise<void> {
  const wanted = plain(value.trim());
  if (!YES.includes(wanted) && !NO.includes(wanted)) throw new PageError(`Use the value true or false for ${named(state, el)}.`);
  const on = (): boolean => (el instanceof HTMLInputElement ? el.checked : ['aria-checked', 'aria-pressed', 'aria-selected'].some((name) => el.getAttribute(name) === 'true'));
  if (on() === YES.includes(wanted)) return;
  if (el instanceof HTMLElement) el.click();
  await pause(50);
  if (on() !== YES.includes(wanted)) throw new PageError(`${named(state, el)} did not change. Try click on it.`);
}

const TOGGLES = ['checkbox', 'radio', 'switch', 'menuitemcheckbox', 'menuitemradio', 'option'];

function fill(state: PageState, el: Element, value: string): void {
  if (!(el instanceof HTMLInputElement) || ['button', 'file'].includes(roleOf(el))) throw new PageError(`${named(state, el)} has no value to set. Use click.`);
  write(el, value);
  if (el.value === value || Number(el.value) === Number(value)) return;
  throw new PageError(`${named(state, el)} did not take that value${el.value === '' ? ': dates are written 2026-01-31, times 14:30' : ` and is now "${el.value}"`}.`);
}

export async function set(state: PageState, ref: string, value: string): Promise<string> {
  const el = elementOf(state, ref);
  if (isSecret(el)) throw new PageError(`${named(state, el)} is a password, code or card field. ${PEOPLE}`);
  if (el.matches(':disabled')) throw new PageError(`${named(state, el)} is disabled now.`);
  if (isField(el) || isEditable(el)) return type(state, ref, value, true);
  await reveal(el);
  if (el instanceof HTMLSelectElement) choose(state, el, value);
  else if (TOGGLES.includes(roleOf(el))) await toggle(state, el, value);
  else fill(state, el, value);
  return `Set ${named(state, el)}.`;
}

function focused(): Element {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el ?? document.body;
}

function enter(el: Element): void {
  if (el instanceof HTMLTextAreaElement) { typeInto(el, '\n', false); return; }
  if (isEditable(el)) { document.execCommand('insertParagraph'); return; }
  if (el instanceof HTMLElement && ['button', 'link'].includes(roleOf(el))) { el.click(); return; }
  const form = el instanceof HTMLInputElement ? el.form : null;
  if (form === null) return;
  const submit = submitOf(form);
  if (submit === null) form.requestSubmit();
  else submit.click();
}

function submitOf(form: HTMLFormElement): HTMLElement | null {
  const found = [...form.elements].find((one) => one.matches('button:not([type]),[type=submit],[type=image]'));
  return found instanceof HTMLElement ? found : null;
}

function nearButtons(el: Element): string {
  let around: Element | null = el;
  for (let i = 0; i < 5 && around !== null && around.querySelector('button,[role=button]') === null; i += 1) around = around.parentElement;
  return [...(around?.querySelectorAll('button,[role=button]') ?? [])].slice(0, 6).map((one) => nameOf(one, 40)).filter(Boolean).join(' | ');
}

export function enterSpot(state: PageState): Spot {
  const el = focused();
  const form = el instanceof HTMLInputElement ? el.form : null;
  const does = form === null ? el : submitOf(form) ?? form;
  const quiet = el instanceof HTMLTextAreaElement || isEditable(el);
  const near = quiet ? nearButtons(el) : '';
  return { x: 0, y: 0, frame: false, script: true, name: named(state, el), label: quiet ? near : nameOf(does, 60), final: quiet ? near !== '' : does !== document.body, payment: form !== null && paymentForm(el) };
}

const CODES: Record<string, number> = { Enter: 13, Escape: 27, Backspace: 8, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 };

function escape(): void {
  const modal = document.querySelector('dialog:modal');
  if (modal instanceof HTMLDialogElement && modal.dispatchEvent(new Event('cancel', { cancelable: true }))) modal.close();
}

function erase(el: Element): void {
  if (isField(el)) write(el, el.value.slice(0, -1));
  else if (isEditable(el)) document.execCommand('delete');
}

const DOES: Record<string, (el: Element) => void> = { Enter: enter, Escape: escape, Backspace: erase };

export function key(state: PageState, name: string): string {
  const el = focused();
  const data = { key: name, code: name, keyCode: CODES[name] ?? 0, bubbles: true, cancelable: true, composed: true };
  if (name === 'Backspace' && isSecret(el)) throw new PageError(`${named(state, el)} is a password, code or card field. ${PEOPLE}`);
  const go = el.dispatchEvent(new KeyboardEvent('keydown', data)) && (name !== 'Enter' || el.dispatchEvent(new KeyboardEvent('keypress', data)));
  if (go) DOES[name]?.(el);
  if (el.isConnected) el.dispatchEvent(new KeyboardEvent('keyup', data));
  return `Pressed ${name} on ${el === document.body ? 'the page' : named(state, el)}.`;
}

const canScroll = (el: Element, across: boolean): boolean => {
  const { overflowX, overflowY } = getComputedStyle(el);
  const [size, whole, overflow] = across ? [el.clientWidth, el.scrollWidth, overflowX] : [el.clientHeight, el.scrollHeight, overflowY];
  return whole > size + 8 && /auto|scroll/.test(overflow);
};

function scroller(across: boolean): Element {
  const root = document.scrollingElement ?? document.documentElement;
  const at = (share: number): Element | null => up(deepest(innerWidth / 2, innerHeight * share), (el) => el !== root && el !== document.body && canScroll(el, across));
  return at(0.5) ?? at(0.8) ?? root;
}

const spanOf = (box: Element, across: boolean): { at: number; size: number; whole: number } => (across
  ? { at: box.scrollLeft, size: box.clientWidth, whole: box.scrollWidth }
  : { at: box.scrollTop, size: box.clientHeight, whole: box.scrollHeight });

export async function scroll(direction: string, pixels: number | undefined): Promise<string> {
  const across = ['left', 'right'].includes(direction);
  const back = ['up', 'left'].includes(direction);
  const box = scroller(across);
  const old = spanOf(box, across);
  box.scrollBy({ [across ? 'left' : 'top']: (pixels ?? old.size * 0.8) * (back ? -1 : 1), behavior: 'instant' });
  await pause(80);
  const { at, size, whole } = spanOf(box, across);
  const left = Math.round(back ? at : whole - at - size);
  const edge = `This is the ${back ? 'start' : 'end'}.`;
  const moved = Math.round(Math.abs(at - old.at));
  if (moved === 0) return `Nothing scrolled. ${edge}`;
  return `Scrolled ${direction} by ${String(moved)} pixels${box === document.scrollingElement ? '' : ' in an inner area'}. ${left > 2 ? `${String(left)} pixels are left that way.` : edge}`;
}
