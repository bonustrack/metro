import { type ReactNode } from 'react';
import { View } from 'react-native';
import { Video } from '@stage-labs/kit/react-native/video';
import { UNSEEN } from '../../lib/style.js';
import type { ChatVideoProps } from '../../lib/video-stage.js';

const WIDE = 16 / 9;

export function ChatVideo({ file, uri, ratio, shown, onVideoSize }: ChatVideoProps): ReactNode {
  return (
    <View style={shown ? null : UNSEEN}>
      <Video url={uri} aspectRatio={ratio ?? WIDE} fit="contain" onVideoSize={onVideoSize} accessibility={{ label: file.name }} />
    </View>
  );
}
