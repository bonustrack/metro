import { describe, expect, test } from 'bun:test';
import { onApple, opensJump, watchJumpKey } from '../src/lib/jump-keys.ts';

type Listener = (event: KeyboardEvent) => void;

const press = { key: 'k', metaKey: false, ctrlKey: true, shiftKey: false, altKey: false, isComposing: false };
const inField = { field: true, dialog: false, apple: false };
const outside = { field: false, dialog: false, apple: false };

function pageWith(place: typeof inField): { type: (keys: Partial<typeof press>, repeat?: boolean) => { typed: boolean; toggles: number }; stop: () => void } {
  const early: Listener[] = [];
  const late: Listener[] = [];
  let toggles = 0;
  const drop = (list: Listener[], listener: Listener): void => { list.splice(list.indexOf(listener), 1); };
  const stop = watchJumpKey(
    {
      addEventListener: (_type, listener, capture) => { (capture ? early : late).push(listener); },
      removeEventListener: (_type, listener, capture) => { drop(capture ? early : late, listener); },
    },
    () => place,
    () => { toggles += 1; },
  );
  const type = (keys: Partial<typeof press>, repeat = false): { typed: boolean; toggles: number } => {
    let stopped = false;
    let typed = true;
    const event = Object.assign(new Event('keydown'), press, keys, { repeat, preventDefault: () => { typed = false; }, stopPropagation: () => { stopped = true; } }) as unknown as KeyboardEvent;
    for (const listener of early) listener(event);
    if (!stopped && !place.field) for (const listener of late) listener(event);
    return { typed, toggles };
  };
  return { type, stop };
}

describe('the Jump shortcut', () => {
  test('it is heard from a text field, which keeps its keys from the page', () => {
    const box = pageWith(inField);
    expect(box.type({})).toEqual({ typed: false, toggles: 1 });
    expect(box.type({ metaKey: true, ctrlKey: false })).toEqual({ typed: false, toggles: 2 });
    box.stop();
    expect(box.type({})).toEqual({ typed: true, toggles: 2 });
  });

  test('plain letters still type, and a held key opens Jump once', () => {
    const box = pageWith(inField);
    expect(box.type({ ctrlKey: false })).toEqual({ typed: true, toggles: 0 });
    expect(box.type({ ctrlKey: false, key: 'j' })).toEqual({ typed: true, toggles: 0 });
    expect(box.type({ key: 'j' })).toEqual({ typed: true, toggles: 0 });
    expect(box.type({})).toEqual({ typed: false, toggles: 1 });
    expect(box.type({}, true)).toEqual({ typed: false, toggles: 1 });
  });

  test('in a text field, Shift, Alt, an input method and another dialog keep the key', () => {
    expect(opensJump(press, inField)).toBe(true);
    expect(opensJump({ ...press, shiftKey: true }, inField)).toBe(false);
    expect(opensJump({ ...press, altKey: true }, inField)).toBe(false);
    expect(opensJump({ ...press, isComposing: true }, inField)).toBe(false);
    expect(opensJump(press, { ...inField, dialog: true })).toBe(false);
  });

  test('on an Apple keyboard, Control K in a text field still deletes to the end of the line', () => {
    const apple = { ...inField, apple: true };
    expect(opensJump(press, apple)).toBe(false);
    expect(opensJump({ ...press, metaKey: true, ctrlKey: false }, apple)).toBe(true);
    expect(opensJump(press, { ...outside, apple: true })).toBe(true);
    expect(onApple('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36')).toBe(true);
    expect(onApple('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36')).toBe(false);
  });
});
