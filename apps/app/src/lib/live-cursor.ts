import { fitted, type Size } from './image-zoom.js';

export interface CursorLayer extends Size {
  left: number;
  top: number;
  scale: number;
}

export function cursorLayer(viewport: Size, area: Size): CursorLayer {
  const { width, height } = fitted(viewport, area);
  return { width, height, left: (area.width - width) / 2, top: (area.height - height) / 2, scale: width / viewport.width };
}
