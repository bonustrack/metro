import { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { IconPress } from './IconPress.js';
import { closeAudio, toggleAudio, useAudio } from '../../lib/audio-stage.js';
import { SHRINK } from '../../lib/style.js';

export const AUDIO_BAR = 48;
const LINE = 2;

const styles = StyleSheet.create({
  link: { flex: 1, minWidth: 0, height: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  line: { position: 'absolute', left: 0, right: 0, bottom: 0, height: LINE, flexDirection: 'row' },
});

export function AudioBar({ top }: { top: number }): ReactNode {
  const palette = useKitPalette();
  const audio = useAudio();
  if (audio === null) return null;
  const { track, playing, loading, problem, position, duration } = audio;
  const { name } = track.file;
  const chat = track.source.title ?? '';
  const share = duration > 0 ? Math.min(1, position / duration) : 0;
  const line = [styles.line, { backgroundColor: palette.border }];
  const done = { flex: share, backgroundColor: palette.link };
  const rest = { flex: 1 - share };
  return (
    <View>
      <Row height={AUDIO_BAR + top} align="center" gap={12} padding={{ x: PANE_GUTTER, top }} background={palette.bg}>
        <IconPress icon={playing ? 'pauseFilled' : 'playFilled'} label={`${playing ? 'Pause' : 'Play'} ${name}`} color={palette.link} busy={loading} onPress={toggleAudio} />
        <RouteLink to={track.back} label={`Open the chat of ${name}`} style={styles.link}>
          <Icon name="audio" size={ICON_SIZE.md} color={palette.sub} />
          <Text size="xs" color={problem === null ? undefined : 'danger'} numberOfLines={1} style={SHRINK}>{problem ?? (chat === '' ? name : `${name} • ${chat}`)}</Text>
        </RouteLink>
        <IconPress icon="close" label="Stop the audio" color={palette.link} onPress={closeAudio} />
      </Row>
      <View style={line} pointerEvents="none">
        <View style={done} />
        <View style={rest} />
      </View>
    </View>
  );
}
