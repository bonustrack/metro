import { useEffect } from 'react';
import type { Point } from './image-zoom.js';
import { useStable } from './use-stable.js';

const LINE_PIXELS = 16;
const NOTCH_MAX = 120;
const WHEEL_SPEED = 0.002;
const PINCH_SPEED = 0.01;

export function wheelFactor({ deltaY, deltaMode, ctrlKey }: Pick<WheelEvent, 'deltaY' | 'deltaMode' | 'ctrlKey'>): number {
  const pixels = deltaMode === 0 ? deltaY : deltaY * LINE_PIXELS;
  const held = Math.min(NOTCH_MAX, Math.max(-NOTCH_MAX, pixels));
  return Math.exp(-held * (ctrlKey && Math.abs(held) < NOTCH_MAX / 2 ? PINCH_SPEED : WHEEL_SPEED));
}

export function useWheelZoom(onZoom: (factor: number, at: Point) => void): void {
  const zoom = useStable(onZoom);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      if (event.deltaY !== 0) zoom(wheelFactor(event), { x: event.clientX, y: event.clientY });
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('wheel', onWheel);
    };
  }, [zoom]);
}
