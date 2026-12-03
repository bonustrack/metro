const MENU_GAP = 8;
const EDGE = 8;

export interface Anchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Placement {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  maxHeight: number;
  minWidth?: number;
}

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

export function placement(box: Anchor, align: 'start' | 'end', viewport: { width: number; height: number }, gap = MENU_GAP): Placement {
  const x = align === 'start' ? box.x : box.x + box.width;
  const y = box.y + box.height + gap;
  const { width, height } = viewport;
  const roomAbove = box.y - gap - EDGE;
  const roomBelow = height - y - EDGE;
  const opensUp = roomAbove > roomBelow;
  const opensLeft = x > width / 2;
  const rightEdge = align === 'start' ? box.x + box.width : x;
  return {
    ...(opensUp ? { bottom: clamp(height - (box.y - gap), EDGE, height) } : { top: clamp(y, EDGE, height) }),
    ...(opensLeft ? { right: clamp(width - rightEdge, EDGE, width) } : { left: clamp(x, EDGE, width) }),
    maxHeight: clamp(opensUp ? roomAbove : roomBelow, 0, Math.max(0, height - EDGE * 2)),
  };
}
