import { createContext, type ReactNode, useContext, useLayoutEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Row } from '@stage-labs/kit/react-native/row';
import { Text } from '@stage-labs/kit/react-native/text';
import { useKitPalette } from '@stage-labs/kit/react-native/theme-context';
import { Icon } from '../Icon.js';
import { ICON_SIZE } from '../ui/sizes.js';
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
    <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={STICKY}>
      <Row height={HEIGHT + top} align="center" justify="center" gap={6} padding={{ x: 16, top }} background={palette.danger}>
        <Icon name="cloudOff" size={ICON_SIZE.sm} color={ON_RED} />
        <Text size="xs" color={ON_RED} numberOfLines={1}>
          You are offline
        </Text>
      </Row>
    </View>
  );
}

export function OfflineFrame({ children }: { children: ReactNode }): ReactNode {
  const offline = !useOnline();
  const insets = useSafeAreaInsets();
  const inner = useMemo(() => (offline ? { ...insets, top: 0 } : insets), [offline, insets]);
  const space = offline ? HEIGHT + insets.top : 0;
  useLayoutEffect(() => {
    if (WEB) document.documentElement.style.setProperty(BANNER_VAR, `${String(space)}px`);
  }, [space]);
  return (
    <>
      {offline ? <Banner top={insets.top} /> : null}
      <BannerSpace.Provider value={space}>
        <SafeAreaInsetsContext.Provider value={inner}>
          <View style={styles.fill}>{children}</View>
        </SafeAreaInsetsContext.Provider>
      </BannerSpace.Provider>
    </>
  );
}
