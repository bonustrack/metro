import { type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { RouteLink } from '../RouteLink.js';
import { ICON_SIZE, PANE_GUTTER } from '../ui/sizes.js';
import { AudioControls } from './AudioControls.js';
import { IconPress } from './IconPress.js';
import { closeAudio, toggleAudio, useAudio } from '../../lib/audio-stage.js';
import { SHRINK } from '../../lib/style.js';

export const AUDIO_BAR = 56;

const styles = StyleSheet.create({
  link: { height: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
});

export function AudioBar({ top }: { top: number }): ReactNode {
  const palette = useKitPalette();
  const audio = useAudio();
  if (audio === null) return null;
  const { track, problem } = audio;
  const { name } = track.file;
  const chat = track.source.title ?? '';
  return (
    <Row height={AUDIO_BAR + top} align="center" gap={12} padding={{ x: PANE_GUTTER, top }} background={palette.bg}>
      <AudioControls audio={audio} name={name} onPlay={toggleAudio}>
        <RouteLink to={track.back} label={`Open the chat of ${name}`} style={styles.link}>
          <Icon name="audio" size={ICON_SIZE.md} color={palette.sub} />
          <Text size="xs" color={problem === null ? undefined : 'danger'} numberOfLines={1} style={SHRINK}>{problem ?? (chat === '' ? name : `${name} • ${chat}`)}</Text>
        </RouteLink>
      </AudioControls>
      <IconPress icon="close" label="Stop the audio" color={palette.link} onPress={closeAudio} />
    </Row>
  );
}
