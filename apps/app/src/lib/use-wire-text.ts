import { useRef, useState } from 'react';
import { editedText, shownText } from './chat-link-text.js';

export interface WireText {
  wire: string;
  read: () => string;
  setWire: (wire: string) => void;
  text: string;
  setText: (text: string) => void;
  wireOf: (text: string) => string;
}

export function useWireText(draft: { read: () => string; keep: (wire: string) => void } | undefined): WireText {
  const [wire, setHeld] = useState(() => draft?.read() ?? '');
  const latest = useRef(wire);
  const setWire = (next: string): void => {
    latest.current = next;
    setHeld(next);
    draft?.keep(next);
  };
  const wireOf = (text: string): string => editedText(latest.current, text);
  return { wire, read: () => latest.current, setWire, text: shownText(wire), setText: (text) => { setWire(wireOf(text)); }, wireOf };
}
