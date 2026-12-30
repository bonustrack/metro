import { type ReactNode, useEffect, useState } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { Slot } from 'expo-router';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { hideAsync, preventAutoHideAsync } from 'expo-splash-screen';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useKitScheme } from '@stage-labs/kit/react-native/theme-context';
import calibreMedium from '../../assets/fonts/Calibre-Medium-Custom.ttf';
import calibreSemibold from '../../assets/fonts/Calibre-Semibold-Custom.ttf';
import { ThemeProvider } from '../lib/theme.js';
import { Screen } from '../components/Screen.js';
import { prepareLocation } from '../lib/location.js';
import { stopLinkDrag } from '../lib/link-drag.js';
import { useOnline } from '../lib/online.js';
import { prepareStorage } from '../lib/storage.js';
import { logError } from '../lib/log.js';
import { checkDevClient } from '../lib/dev-client.js';
import { followAppUpdates } from '../lib/app-update.js';

export const unstable_settings = Platform.OS === 'web' ? {} : { anchor: 'index' };

const FONTS = { 'Calibre-Medium': calibreMedium, 'Calibre-Semibold': calibreSemibold };

const styles = StyleSheet.create({ fill: { flex: 1 } });

prepareLocation();
stopLinkDrag();
preventAutoHideAsync().catch(logError('splash'));

function SchemeStatusBar(): ReactNode {
  const dark = useKitScheme() === 'dark';
  const online = useOnline();
  return <StatusBar style={dark || !online ? 'light' : 'dark'} />;
}

export default function RootLayout(): ReactNode {
  const [fonts, fontError] = useFonts(FONTS);
  const [stored, setStored] = useState(false);
  useEffect(() => {
    prepareStorage()
      .catch(logError('storage'))
      .finally(() => {
        setStored(true);
      });
  }, []);
  const ready = (fonts || fontError !== null) && stored;
  useEffect(() => followAppUpdates(), []);
  useEffect(() => {
    if (!ready) return;
    hideAsync().catch(logError('splash'));
    checkDevClient().catch(logError('dev-client'));
  }, [ready]);
  if (!ready) return <Slot />;
  return (
    <SafeAreaProvider>
      <GestureHandlerRootView style={styles.fill}>
        <ThemeProvider>
          <SchemeStatusBar />
          <Screen />
        </ThemeProvider>
        <Slot />
      </GestureHandlerRootView>
    </SafeAreaProvider>
  );
}
