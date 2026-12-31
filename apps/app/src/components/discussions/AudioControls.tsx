import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { IconPress } from './IconPress.js';
import { SeekBar } from './SeekBar.js';
import { cycleAudioRate, seekAudio, type AudioState } from '../../lib/audio-stage.js';
import { clockWords } from '../../lib/chat-files.js';

const styles = StyleSheet.create({
  speed: { width: 40, height: 24, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7 },
});

function Speed({ rate }: { rate: number }): ReactNode {
  const label = `${String(rate)}x`;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Playback speed, ${label}`} hitSlop={6} onPress={cycleAudioRate} style={({ pressed }) => [styles.speed, pressed ? styles.pressed : null]}>
      <Text size="xs" fontWeight="semibold" numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

function Timeline({ name, position, duration }: { name: string; position: number; duration: number }): ReactNode {
  const [scrub, setScrub] = useState<number | null>(null);
  const shown = scrub === null ? position : scrub * duration;
  return (
    <Row align="center" gap={8}>
      <SeekBar progress={duration > 0 ? Math.min(1, shown / duration) : 0} enabled={duration > 0} label={`Seek ${name}`} onScrub={setScrub} onSeek={seekAudio} />
      <Text size="2xs" color="secondary" numberOfLines={1}>{duration > 0 ? `${clockWords(shown)} / ${clockWords(duration)}` : clockWords(shown)}</Text>
    </Row>
  );
}

interface AudioControlsProps {
  audio: AudioState | null;
  name: string;
  onPlay: () => void;
  children?: ReactNode;
}

export function AudioControls({ audio, name, onPlay, children }: AudioControlsProps): ReactNode {
  const palette = useKitPalette();
  const ready = audio !== null && !audio.loading && audio.problem === null;
  const playing = ready && audio.playing;
  return (
    <>
      <IconPress icon={playing ? 'pauseFilled' : 'playFilled'} label={`${playing ? 'Pause' : 'Play'} ${name}`} color={palette.link} busy={audio?.loading} onPress={onPlay} />
      <Column weight={1} minWidth={0}>
        {children}
        <Timeline name={name} position={ready ? audio.position : 0} duration={ready ? audio.duration : 0} />
      </Column>
      {ready ? <Speed rate={audio.rate} /> : null}
    </>
  );
}
