import { useEffect, useLayoutEffect, type RefObject } from 'react';
import type { TextInput } from 'react-native';

const HANDOVER_MS = 1_000;

let leftFocused = 0;

export function useFocusHandover(input: RefObject<TextInput | null>): void {
  useLayoutEffect(
    () => () => {
      if (input.current?.isFocused() === true) leftFocused = Date.now();
    },
    [input],
  );
  useEffect(() => {
    if (Date.now() - leftFocused < HANDOVER_MS) input.current?.focus();
  }, [input]);
}
