import { type ReactNode, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { VideoView } from 'expo-video';
import { Column } from '@stage-labs/kit/react-native/column';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { IconPress } from './IconPress.js';
import { SeekBar } from './SeekBar.js';
import { clockWords } from '../../lib/chat-files.js';
import { logError } from '../../lib/log.js';
import { UNSEEN } from '../../lib/style.js';
import { useVideoPlayback } from '../../lib/video-player.js';
import type { ChatVideoProps } from '../../lib/video-stage.js';

const WIDE = 16 / 9;
const PLAY = 56;

const styles = StyleSheet.create({
  frame: { width: '100%', borderRadius: 12, overflow: 'hidden', backgroundColor: '#000000' },
  video: { width: '100%', height: '100%' },
  cover: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  play: { width: PLAY, height: PLAY, borderRadius: PLAY / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0, 0, 0, 0.6)' },
});

export function ChatVideo({ file, uri, ratio, shown, onVideoSize }: ChatVideoProps): ReactNode {
  const palette = useKitPalette();
  const view = useRef<VideoView>(null);
  const { player, playing, position, duration, problem, toggle, seek } = useVideoPlayback(uri, onVideoSize);
  const [scrub, setScrub] = useState<number | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const at = scrub === null ? position : scrub * duration;
  const label = `${playing ? 'Pause' : 'Play'} ${file.name}`;
  const expand = (): void => {
    view.current?.enterFullscreen().catch(logError('chat video'));
  };
  return (
    <View style={shown ? null : UNSEEN}>
      <Column gap={8}>
        <View style={[styles.frame, { aspectRatio: ratio ?? WIDE }]}>
          <View style={styles.video} pointerEvents="none">
            <VideoView
              ref={view}
              player={player}
              style={styles.video}
              surfaceType="textureView"
              nativeControls={fullscreen}
              contentFit="contain"
              onFullscreenEnter={() => { setFullscreen(true); }}
              onFullscreenExit={() => { setFullscreen(false); }}
              playsInline
            />
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={toggle} style={styles.cover}>
            {playing ? null : (
              <View style={styles.play}>
                <Icon name="playFilled" size={ICON_SIZE.lg} color="#ffffff" />
              </View>
            )}
          </Pressable>
        </View>
        <Row align="center" gap={8}>
          <IconPress icon={playing ? 'pauseFilled' : 'playFilled'} label={label} color={palette.link} onPress={toggle} />
          <SeekBar progress={duration > 0 ? Math.min(1, at / duration) : 0} enabled={duration > 0} label={`Seek ${file.name}`} onScrub={setScrub} onSeek={seek} />
          <Text size="2xs" color="secondary" numberOfLines={1}>{`${clockWords(at)} / ${clockWords(duration)}`}</Text>
          <IconPress icon="fullscreen" label={`Full screen ${file.name}`} color={palette.sub} onPress={expand} />
        </Row>
        {problem === null ? null : <Text size="2xs" color="danger" numberOfLines={3}>{problem}</Text>}
      </Column>
    </View>
  );
}
