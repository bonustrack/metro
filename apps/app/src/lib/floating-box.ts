export interface Spot {
  right: number;
  bottom: number;
  side: number;
}

export interface Area {
  width: number;
  height: number;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se';

export const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se'];

const SIDE_MIN = 200;
const SIDE_MAX = 960;
const MARGIN = 8;

const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), Math.max(low, high));

function sideIn(side: number, ratio: number, area: Area): number {
  const wide = ratio >= 1;
  const byWidth = (area.width - MARGIN * 2) / (wide ? 1 : ratio);
  const byHeight = (area.height - MARGIN * 2) * (wide ? ratio : 1);
  return clamp(side, SIDE_MIN, Math.min(SIDE_MAX, byWidth, byHeight));
}

const sized = (side: number, ratio: number): Area => (ratio >= 1 ? { width: Math.round(side), height: Math.round(side / ratio) } : { width: Math.round(side * ratio), height: Math.round(side) });

export function boxOf(spot: Spot, ratio: number, area: Area): Box {
  const { width, height } = sized(sideIn(spot.side, ratio, area), ratio);
  const right = clamp(spot.right, MARGIN, area.width - width - MARGIN);
  const bottom = clamp(spot.bottom, MARGIN, area.height - height - MARGIN);
  return { left: area.width - right - width, top: area.height - bottom - height, width, height };
}

export const spotOf = (box: Box, area: Area): Spot => ({
  right: area.width - box.left - box.width,
  bottom: area.height - box.top - box.height,
  side: Math.max(box.width, box.height),
});

export const movedSpot = (start: Box, dx: number, dy: number, area: Area): Spot => spotOf({ ...start, left: start.left + dx, top: start.top + dy }, area);

export function resizedSpot(start: Box, corner: Corner, dx: number, dy: number, area: Area): Spot {
  const ratio = start.width / start.height;
  const east = corner.endsWith('e');
  const south = corner.startsWith('s');
  const across = east ? dx : -dx;
  const down = (south ? dy : -dy) * ratio;
  const wider = start.width + (Math.abs(across) > Math.abs(down) ? across : down);
  const { width, height } = sized(sideIn(ratio >= 1 ? wider : wider / ratio, ratio, area), ratio);
  const left = east ? start.left : start.left + start.width - width;
  const top = south ? start.top : start.top + start.height - height;
  return spotOf({ left, top, width, height }, area);
}
