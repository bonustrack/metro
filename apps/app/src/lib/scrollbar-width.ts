import { WEB } from './style.js';

let measured: number | null = null;

export function scrollbarWidth(): number {
  if (!WEB) return 0;
  if (measured === null) {
    const probe = document.createElement('div');
    probe.style.cssText = 'position: absolute; visibility: hidden; width: 100px; overflow-y: scroll';
    document.body.append(probe);
    measured = probe.offsetWidth - probe.clientWidth;
    probe.remove();
  }
  return measured;
}
