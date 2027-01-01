import { createContext, type ReactNode, useContext, useLayoutEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { AUDIO_BAR, AudioBar } from '../discussions/AudioBar.js';
import { PhoneBrowserBar, PhoneBrowserStage } from '../phone-browser/PhoneBrowserStage.js';
import { ICON_SIZE } from '../ui/sizes.js';
import { useAudioTrack } from '../../lib/audio-stage.js';
import { useOnline } from '../../lib/online.js';
import { usePhonePlace } from '../../lib/phone-browser.js';
import { BANNER_VAR, UNREACHED, WEB, webOnly } from '../../lib/style.js';

const HEIGHT = 28;
const ON_RED = '#ffffff';

const styles = StyleSheet.create({
  fill: { flex: 1 },
  unseen: { opacity: 0 },
});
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

interface Bars {
  offline: boolean;
  audio: boolean;
  phone: boolean;
}

const heightOf = ({ offline, audio, phone }: Bars): number => (offline ? HEIGHT : 0) + (audio ? AUDIO_BAR : 0) + (phone ? AUDIO_BAR : 0);

function TopBars({ offline, audio, phone, top }: Bars & { top: number }): ReactNode {
  return (
    <View collapsable={false} style={STICKY}>
      {offline ? <Banner top={top} /> : null}
      {audio ? <AudioBar top={offline ? 0 : top} /> : null}
      {phone ? <PhoneBrowserBar top={offline || audio ? 0 : top} /> : null}
    </View>
  );
}

export function BannerFrame({ children }: { children: ReactNode }): ReactNode {
  const insets = useSafeAreaInsets();
  const palette = useKitPalette();
  const place = usePhonePlace();
  const bars = { offline: !useOnline(), audio: useAudioTrack() !== null, phone: place === 'bar' };
  const height = heightOf(bars);
  const covered = height > 0;
  const under = heightOf({ ...bars, phone: false });
  const inner = useMemo(() => (covered ? { ...insets, top: 0 } : insets), [covered, insets]);
  const space = covered ? height + insets.top : 0;
  useLayoutEffect(() => {
    if (WEB) document.documentElement.style.setProperty(BANNER_VAR, `${String(space)}px`);
  }, [space]);
  return (
    <>
      <PhoneBrowserStage top={under > 0 ? under + insets.top : 0} />
      {covered ? <TopBars {...bars} top={insets.top} /> : null}
      <BannerSpace.Provider value={space}>
        <SafeAreaInsetsContext.Provider value={inner}>
          <View collapsable={false} {...(place === 'full' ? UNREACHED : null)} style={place === 'none' ? styles.fill : [styles.fill, { backgroundColor: palette.bg }, place === 'full' ? styles.unseen : null]}>{children}</View>
        </SafeAreaInsetsContext.Provider>
      </BannerSpace.Provider>
    </>
  );
}
