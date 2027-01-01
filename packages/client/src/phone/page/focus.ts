import type { PageState } from './state.js';

export function focused(): Element {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el ?? document.body;
}

function tell(el: Element, types: [string, string], relatedTarget: Element): void {
  if (el === document.body || !el.isConnected) return;
  for (const type of types) el.dispatchEvent(new FocusEvent(type, { bubbles: type.startsWith('focus') && type !== 'focus', composed: true, relatedTarget }));
}

export function tellFocus(state: PageState): void {
  const [old, now] = [state.focused ?? document.body, focused()];
  if (old === now) return;
  state.focused = now;
  if (document.hasFocus()) return;
  tell(old, ['blur', 'focusout'], now);
  tell(now, ['focus', 'focusin'], old);
}
