import { describe, expect, test } from 'bun:test';
import { decodeWhole, doubleTapped, dragged, fitted, isZoomed, outside, pinched, settled, UNZOOMED } from '../src/lib/image-zoom.ts';
import { wheelFactor } from '../src/lib/wheel-zoom.ts';

const screen = { width: 400, height: 800 };
const shown = { width: 300, height: 600 };

describe('zooming an opened picture', () => {
  test('a picture fits its area and keeps its shape', () => {
    expect(fitted({ width: 1000, height: 500 }, { width: 300, height: 700 })).toEqual({ width: 300, height: 150 });
    expect(fitted(null, screen)).toEqual(screen);
  });

  test('the point under the fingers stays under them, and follows them', () => {
    const zoom = pinched(UNZOOMED, 2, { x: 50, y: -100 }, { x: 60, y: -90 });
    expect(zoom.x + 50 * zoom.scale).toBe(60);
    expect(zoom.y - 100 * zoom.scale).toBe(-90);
  });

  test('a picture pinched too small or too large comes back', () => {
    const small = pinched(UNZOOMED, 0.5, { x: 0, y: 0 }, { x: 0, y: 0 });
    expect(small.scale).toBeGreaterThan(0.5);
    expect(settled(small, shown, screen)).toEqual(UNZOOMED);
    expect(settled(pinched(UNZOOMED, 20, { x: 0, y: 0 }, { x: 0, y: 0 }), shown, screen).scale).toBe(5);
  });

  test('a zoomed picture stops at its edges, and does not move on a side that fits', () => {
    expect(settled({ scale: 2, x: 900, y: -900 }, shown, screen)).toEqual({ scale: 2, x: 100, y: -200 });
    expect(settled({ scale: 1.2, x: 50, y: 50 }, shown, screen)).toEqual({ scale: 1.2, x: 0, y: 0 });
    const past = dragged({ scale: 2, x: 100, y: 0 }, { x: 100, y: 0 }, shown, screen).x;
    expect(past).toBeGreaterThan(100);
    expect(past).toBeLessThan(200);
  });

  test('a click is outside only past the edges of the picture as it is shown', () => {
    expect(outside({ x: 140, y: 0 }, UNZOOMED, shown)).toBe(false);
    expect(outside({ x: 160, y: 0 }, UNZOOMED, shown)).toBe(true);
    expect(outside({ x: 160, y: 0 }, { scale: 1.2, x: 0, y: 0 }, shown)).toBe(false);
    expect(outside({ x: 0, y: -390 }, { scale: 1.2, x: 0, y: 0 }, shown)).toBe(true);
  });

  test('the wheel zooms in upwards and out downwards, and a trackpad pinch goes faster', () => {
    const turn = (deltaY: number, ctrlKey = false, deltaMode = 0): number => wheelFactor({ deltaY, deltaMode, ctrlKey });
    expect(turn(-100)).toBeGreaterThan(1);
    expect(turn(-100) * turn(100)).toBeCloseTo(1);
    expect(turn(-10, true)).toBeGreaterThan(turn(-10));
    expect(turn(-3, false, 1)).toBe(turn(-48));
    expect(turn(-5000)).toBe(turn(-120));
  });

  test('a double tap zooms in, and the next one zooms out', () => {
    const zoom = doubleTapped(UNZOOMED, { x: 40, y: 80 }, shown, screen);
    expect(zoom).toEqual({ scale: 2.5, x: -60, y: -120 });
    expect(isZoomed(zoom)).toBe(true);
    expect(doubleTapped(zoom, { x: 0, y: 0 }, shown, screen)).toEqual(UNZOOMED);
  });

  test('only a picture that fits in memory is decoded whole', () => {
    expect(decodeWhole({ width: 4000, height: 3000 })).toBe(true);
    expect(decodeWhole({ width: 8000, height: 6000 })).toBe(false);
    expect(decodeWhole(null)).toBe(false);
  });
});
