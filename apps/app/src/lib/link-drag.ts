import { Platform } from 'react-native';

const inLink = (target: EventTarget | null): boolean => target instanceof Element && target.closest('a[href]') !== null;

export function stopLinkDrag(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  document.addEventListener('dragstart', (event) => {
    if (inLink(event.target)) event.preventDefault();
  }, true);
}
