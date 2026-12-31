import { type ReactNode, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { webOnly } from '../../lib/style.js';

const HIT = 24;
const TRACK = 4;
const THUMB = 14;
const KEY_STEP = 0.05;

const styles = StyleSheet.create({
  hit: { flex: 1, height: HIT, justifyContent: 'center' },
  track: { height: TRACK, borderRadius: TRACK / 2, overflow: 'hidden' },
  fill: { height: TRACK },
  thumb: { position: 'absolute', top: (HIT - THUMB) / 2, width: THUMB, height: THUMB, borderRadius: THUMB / 2, borderWidth: 1 },
});

const POINTER = webOnly({ cursor: 'pointer' });

export const seekFraction = (offset: number, width: number): number => (width > 0 && Number.isFinite(offset) ? Math.max(0, Math.min(1, offset / width)) : 0);

interface SeekBarProps {
  progress: number;
  enabled: boolean;
  label: string;
  onScrub: (fraction: number | null) => void;
  onSeek: (fraction: number) => void;
}

export function SeekBar({ progress, enabled, label, onScrub, onSeek }: SeekBarProps): ReactNode {
  const palette = useKitPalette();
  const measured = useRef(0);
  const [width, setWidth] = useState(0);
  const handlers = useRef({ onScrub, onSeek });
  handlers.current = { onScrub, onSeek };
  const gesture = useMemo(() => {
    const at = (x: number): number => seekFraction(x - THUMB / 2, measured.current - THUMB);
    return Gesture.Pan()
      .runOnJS(true)
      .enabled(enabled)
      .minDistance(0)
      .shouldCancelWhenOutside(false)
      .onBegin((e) => { handlers.current.onScrub(at(e.x)); })
      .onUpdate((e) => { handlers.current.onScrub(at(e.x)); })
      .onEnd((e) => { handlers.current.onSeek(at(e.x)); })
      .onFinalize(() => { handlers.current.onScrub(null); });
  }, [enabled]);
  const left = progress * Math.max(0, width - THUMB);
  const track = StyleSheet.flatten([styles.track, { backgroundColor: palette.border }]);
  const fill = StyleSheet.flatten([styles.fill, { width: left + THUMB / 2, backgroundColor: palette.link }]);
  const thumb = StyleSheet.flatten([styles.thumb, { left, backgroundColor: palette.link, borderColor: palette.border }]);
  return (
    <GestureDetector gesture={gesture}>
      <View
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityState={{ disabled: !enabled }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => {
          if (enabled) onSeek(Math.max(0, Math.min(1, progress + (e.nativeEvent.actionName === 'increment' ? KEY_STEP : -KEY_STEP))));
        }}
        onLayout={(e) => {
          measured.current = e.nativeEvent.layout.width;
          setWidth(e.nativeEvent.layout.width);
        }}
        style={enabled ? [styles.hit, POINTER] : styles.hit}
      >
        <View style={track} pointerEvents="none">
          <View style={fill} />
        </View>
        {enabled ? <View style={thumb} pointerEvents="none" /> : null}
      </View>
    </GestureDetector>
  );
}
