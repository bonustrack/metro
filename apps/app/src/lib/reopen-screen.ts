import { useEffect } from 'react';
import { AppState } from 'react-native';
import { router } from 'expo-router';
import { location } from '@metro-labs/client/platform';
import type { Selection } from '@metro-labs/client/selection';
import { keepLastScreen, leavesReopened, takeLaunchScreens } from './last-screen.js';
import { go } from './nav.js';
import { WEB } from './style.js';

export function reopenLastScreen(): boolean {
  if (WEB) return false;
  const screens = takeLaunchScreens(location().hash());
  screens.forEach(go);
  return screens.length > 0;
}

export function useKeepLastScreen(selection: Selection): void {
  useEffect(() => {
    if (WEB) return undefined;
    const watch = AppState.addEventListener('change', (state) => {
      if (state !== 'active') keepLastScreen(selection);
    });
    return () => {
      watch.remove();
    };
  }, [selection]);
}

export function useStartWhenGone(selection: Selection, gone: boolean): void {
  useEffect(() => {
    if (gone && leavesReopened(selection)) router.dismissAll();
  }, [selection, gone]);
}
