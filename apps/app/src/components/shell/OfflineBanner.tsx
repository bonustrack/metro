import { createContext, type ReactNode, useContext, useLayoutEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { AUDIO_BAR, AudioBar } from '../discussions/AudioBar.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { useAudioTrack } from '../../lib/audio-stage.js';
import { useOnline } from '../../lib/online.js';
import { BANNER_VAR, WEB, webOnly } from '../../lib/style.js';

const HEIGHT = 28;
const ON_RED = '#ffffff';

const styles = StyleSheet.create({ fill: { flex: 1 } });
const STICKY = webOnly({ position: 'sticky', top: 0, zIndex: 20 });

const BannerSpace = createContext(0);

export const useBannerSpace = (): number => useContext(BannerSpace);

function Banner({ top }: { top: number }): ReactNode {
  const palette = useKitPalette();
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="polite">
      <Row height={HEIGHT + top} align="center" justify="center" gap={6} padding={{ x: 16, top }} background={palette.danger}>
        <Icon name="cloudOff" size={ICON_SIZE.sm} color={ON_RED} />
        <Text size="xs" color={ON_RED} numberOfLines={1}>
          You are offline
        </Text>
      </Row>
    </View>
  );
}

export function BannerFrame({ children }: { children: ReactNode }): ReactNode {
  const offline = !useOnline();
  const insets = useSafeAreaInsets();
  const audio = useAudioTrack() !== null;
  const covered = offline || audio;
  const inner = useMemo(() => (covered ? { ...insets, top: 0 } : insets), [covered, insets]);
  const space = covered ? (offline ? HEIGHT : 0) + (audio ? AUDIO_BAR : 0) + insets.top : 0;
  useLayoutEffect(() => {
    if (WEB) document.documentElement.style.setProperty(BANNER_VAR, `${String(space)}px`);
  }, [space]);
  return (
    <>
      {covered ? (
        <View style={STICKY}>
          {offline ? <Banner top={insets.top} /> : null}
          {audio ? <AudioBar top={offline ? 0 : insets.top} /> : null}
        </View>
      ) : null}
      <BannerSpace.Provider value={space}>
        <SafeAreaInsetsContext.Provider value={inner}>
          <View style={styles.fill}>{children}</View>
        </SafeAreaInsetsContext.Provider>
      </BannerSpace.Provider>
    </>
  );
}
