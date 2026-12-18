import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@stage-labs/kit/react-native/text';
import { Tooltip } from '@stage-labs/kit/react-native/tooltip';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { edgeShift, type RailTipState, useRailTip } from '../../lib/rail-tip-store.js';
import { webOnly } from '../../lib/style.js';

const LAYER = webOnly({ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 1000, pointerEvents: 'none' });
const ABOVE = webOnly({ position: 'absolute', transform: 'translate(-50%, -100%)', width: 'max-content' });
const BELOW = webOnly({ position: 'absolute', transform: 'translate(-50%, 0)', width: 'max-content' });
const BESIDE = webOnly({ position: 'absolute', transform: 'translate(0, -50%)', width: 'max-content' });

type Side = 'above' | 'below' | 'beside';

const PLACES = { above: ABOVE, below: BELOW, beside: BESIDE } as const;
const ARROWS = { above: 'down', below: 'up', beside: 'left' } as const;

function sideOf(tip: RailTipState): Side {
  if (tip.beside === true) return 'beside';
  return tip.below === true ? 'below' : 'above';
}

function shiftOf(tip: RailTipState | null, node: unknown): number {
  if (tip === null || tip.beside === true || typeof HTMLElement === 'undefined' || !(node instanceof HTMLElement)) return 0;
  return edgeShift(tip.x, node.getBoundingClientRect().width, window.innerWidth);
}

export function RailTipLayer(): ReactNode {
  const tip = useRailTip();
  const palette = useKitPalette();
  const box = useRef<View>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    setShift(shiftOf(tip, box.current));
  }, [tip]);
  if (tip === null) return null;
  const trailing = tip.shortcut === undefined ? undefined : <Text size="sm" color={palette.sub}>{tip.shortcut}</Text>;
  const side = sideOf(tip);
  const where = StyleSheet.flatten([PLACES[side], { left: tip.x, top: tip.y }]);
  return (
    <View pointerEvents="none" style={LAYER}>
      <View ref={box} pointerEvents="none" style={where}>
        <Tooltip label={tip.label} trailing={trailing} arrow={ARROWS[side]} bubbleOffset={shift} />
      </View>
    </View>
  );
}
