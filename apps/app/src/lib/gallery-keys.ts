import { useEffect } from 'react';
import { galleryKeyStep } from './chat-gallery.js';
import { plainKey, typing } from './list-keys.js';
import { useStable } from './use-stable.js';

export function useGalleryKeys(onStep: (delta: number) => void): void {
  const step = useStable(onStep);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const onKey = (event: KeyboardEvent): void => {
      const delta = event.defaultPrevented || typing(event.target) ? 0 : galleryKeyStep(plainKey(event));
      if (delta === 0) return;
      event.preventDefault();
      step(delta);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [step]);
}
