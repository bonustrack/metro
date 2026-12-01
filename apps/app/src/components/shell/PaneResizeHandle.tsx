import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View, type PointerEvent, type ViewStyle } from 'react-native';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import type { PaneWidth } from '../../lib/pane-width.js';
import { webOnly } from '../../lib/style.js';

const DOUBLE_TAP_MS = 300;
const TAP_SLOP = 3;
const HANDLE_WIDTH = 8;
const BAR_WIDTH = 4;

type Edge = 'left' | 'right';

const GROW: Record<Edge, number> = { left: -1, right: 1 };

const atEdge = (edge: Edge, offset: number): ViewStyle => ({ position: 'absolute', top: 0, bottom: 0, [edge]: offset });

const HANDLE_INPUT = webOnly({ zIndex: 4, cursor: 'col-resize', touchAction: 'none' });

const styles = StyleSheet.create({
  left: { ...atEdge('left', -HANDLE_WIDTH / 2), width: HANDLE_WIDTH },
  right: { ...atEdge('right', -HANDLE_WIDTH / 2), width: HANDLE_WIDTH },
  barLeft: { ...atEdge('left', HANDLE_WIDTH / 2 - 1), width: BAR_WIDTH, pointerEvents: 'none' },
  barRight: { ...atEdge('right', HANDLE_WIDTH / 2 - 1), width: BAR_WIDTH, pointerEvents: 'none' },
});

interface Drag {
  x: number;
  y: number;
  width: number;
}

function setResizing(on: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.style.cursor = on ? 'col-resize' : '';
  document.body.style.userSelect = on ? 'none' : '';
}

const isTap = (drag: Drag, x: number, y: number): boolean => Math.abs(x - drag.x) < TAP_SLOP && Math.abs(y - drag.y) < TAP_SLOP;

type Pointer = globalThis.PointerEvent;

function Handle({ pane, edge }: { pane: PaneWidth; edge: Edge }): ReactNode {
  const palette = useKitPalette();
  const ending = useRef<(() => void) | null>(null);
  const lastTap = useRef(0);
  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);
  useEffect(() => () => { ending.current?.(); }, []);
  const tapped = (): void => {
    const now = Date.now();
    if (now - lastTap.current < DOUBLE_TAP_MS) pane.reset();
    lastTap.current = now;
  };
  const down = (event: PointerEvent): void => {
    const { button, clientX, clientY } = event.nativeEvent;
    if (button !== 0 || typeof window === 'undefined') return;
    event.preventDefault();
    const drag: Drag = { x: clientX, y: clientY, width: pane.get() };
    const move = (moved: Pointer): void => { pane.set(drag.width + GROW[edge] * (moved.clientX - drag.x)); };
    const end = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', end);
      ending.current = null;
      setResizing(false);
      setDragging(false);
    };
    const up = (released: Pointer): void => {
      end();
      if (isTap(drag, released.clientX, released.clientY)) tapped();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', end);
    ending.current = end;
    setResizing(true);
    setDragging(true);
  };
  const bar = StyleSheet.flatten([edge === 'left' ? styles.barLeft : styles.barRight, hovered || dragging ? { backgroundColor: palette.border } : null]);
  return (
    <View
      accessibilityLabel="Drag to resize, double click to reset"
      onPointerDown={down}
      onPointerEnter={() => { setHovered(true); }}
      onPointerLeave={() => { setHovered(false); }}
      style={StyleSheet.flatten([edge === 'left' ? styles.left : styles.right, HANDLE_INPUT])}
    >
      <View style={bar} />
    </View>
  );
}

export function PaneResizeHandle({ pane, edge }: { pane: PaneWidth; edge: Edge }): ReactNode {
  return Platform.OS === 'web' ? <Handle pane={pane} edge={edge} /> : null;
}
