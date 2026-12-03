import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { plainKey } from './list-keys.js';

export function useMenuKeys(onKey: (key: string) => boolean): void {
  const latest = useRef(onKey);
  useEffect(() => {
    latest.current = onKey;
  });
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const listen = (event: KeyboardEvent): void => {
      const key = plainKey(event);
      if (key === null || !latest.current(key)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', listen, true);
    return () => {
      window.removeEventListener('keydown', listen, true);
    };
  }, []);
}
