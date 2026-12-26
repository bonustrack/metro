import { isJumpKey } from './jump.js';

interface JumpPress {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing: boolean;
}

interface JumpPlace {
  field: boolean;
  dialog: boolean;
  apple: boolean;
}

interface KeyPage {
  addEventListener: (type: 'keydown', listener: (event: KeyboardEvent) => void, capture: boolean) => void;
  removeEventListener: (type: 'keydown', listener: (event: KeyboardEvent) => void, capture: boolean) => void;
}

export function opensJump(press: JumpPress, { field, dialog, apple }: JumpPlace): boolean {
  if (!isJumpKey(press.key, press.metaKey, press.ctrlKey)) return false;
  if (!field) return true;
  if (press.shiftKey || press.altKey || press.isComposing || dialog) return false;
  return press.metaKey || !apple;
}

export const onApple = (agent: string): boolean => agent.includes('Mac OS X');

export function watchJumpKey(page: KeyPage, placeOf: (event: KeyboardEvent) => JumpPlace, toggle: () => void): () => void {
  const onKey = (event: KeyboardEvent): void => {
    if (!opensJump(event, placeOf(event))) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) toggle();
  };
  page.addEventListener('keydown', onKey, true);
  return () => { page.removeEventListener('keydown', onKey, true); };
}
