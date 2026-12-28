export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Zoom extends Point {
  scale: number;
}

export const UNZOOMED: Zoom = { scale: 1, x: 0, y: 0 };

const SCALE_MAX = 5;
const SCALE_TAP = 2.5;
const ZOOMED = 1.01;
const GIVE = 0.3;
const GLIDE_SECONDS = 0.15;
const SHARP_PIXELS = 16_000_000;

export const isZoomed = (zoom: Zoom): boolean => zoom.scale > ZOOMED;

const between = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const eased = (value: number, min: number, max: number): number => {
  const held = between(value, min, max);
  return held + (value - held) * GIVE;
};

export function fitted(image: Size | null, area: Size): Size {
  if (image === null || image.width <= 0 || image.height <= 0) return area;
  const ratio = Math.min(area.width / image.width, area.height / image.height);
  return { width: image.width * ratio, height: image.height * ratio };
}

const room = (shown: Size, screen: Size, scale: number): Point => ({
  x: Math.max(0, (shown.width * scale - screen.width) / 2),
  y: Math.max(0, (shown.height * scale - screen.height) / 2),
});

export function pinched(from: Zoom, factor: number, start: Point, now: Point): Zoom {
  const scale = eased(from.scale * factor, 1, SCALE_MAX);
  const by = scale / from.scale;
  return { scale, x: now.x - (start.x - from.x) * by, y: now.y - (start.y - from.y) * by };
}

export function dragged(from: Zoom, by: Point, shown: Size, screen: Size): Zoom {
  const max = room(shown, screen, from.scale);
  return { scale: from.scale, x: eased(from.x + by.x, -max.x, max.x), y: eased(from.y + by.y, -max.y, max.y) };
}

export function settled(zoom: Zoom, shown: Size, screen: Size, anchor: Point = { x: 0, y: 0 }): Zoom {
  const scale = between(zoom.scale, 1, SCALE_MAX);
  if (scale <= ZOOMED) return UNZOOMED;
  const at = scale === zoom.scale ? zoom : pinched(zoom, scale / zoom.scale, anchor, anchor);
  const max = room(shown, screen, scale);
  return { scale, x: between(at.x, -max.x, max.x), y: between(at.y, -max.y, max.y) };
}

export const glided = (zoom: Zoom, velocity: Point): Zoom => ({ scale: zoom.scale, x: zoom.x + velocity.x * GLIDE_SECONDS, y: zoom.y + velocity.y * GLIDE_SECONDS });

export const doubleTapped = (zoom: Zoom, at: Point, shown: Size, screen: Size): Zoom =>
  isZoomed(zoom) ? UNZOOMED : settled(pinched(UNZOOMED, SCALE_TAP, at, at), shown, screen);

export const outside = (at: Point, zoom: Zoom, shown: Size): boolean =>
  Math.abs(at.x - zoom.x) > (shown.width * zoom.scale) / 2 || Math.abs(at.y - zoom.y) > (shown.height * zoom.scale) / 2;

export const decodeWhole = (image: Size | null): boolean => image !== null && image.width * image.height <= SHARP_PIXELS;
