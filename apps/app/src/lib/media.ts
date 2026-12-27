import { useSyncExternalStore } from 'react';
import { Dimensions, Platform } from 'react-native';

const NARROW_MAX = 1011;
const STACK_MAX = 720;

const watchWindow = (listener: () => void): (() => void) => {
  const watch = Dimensions.addEventListener('change', listener);
  return () => {
    watch.remove();
  };
};

const narrowNow = (): boolean => Platform.OS !== 'web' || Dimensions.get('window').width <= NARROW_MAX;

const stackedNow = (): boolean => Dimensions.get('window').width <= STACK_MAX;

export const useIsNarrow = (): boolean => useSyncExternalStore(watchWindow, narrowNow, narrowNow);

export function useIsTouch(): boolean {
  if (Platform.OS !== 'web') return true;
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

const ZOOMED = 1.01;

const watchZoom = (listener: () => void): (() => void) => {
  const view = Platform.OS === 'web' ? window.visualViewport : null;
  view?.addEventListener('resize', listener);
  return () => {
    view?.removeEventListener('resize', listener);
  };
};

const zoomedNow = (): boolean => Platform.OS === 'web' && (window.visualViewport?.scale ?? 1) > ZOOMED;

export function useSwipesTabs(): boolean {
  const narrow = useIsNarrow();
  const touch = useIsTouch();
  const zoomed = useSyncExternalStore(watchZoom, zoomedNow, zoomedNow);
  return narrow && touch && !zoomed;
}

export const useIsStacked = (): boolean => useSyncExternalStore(watchWindow, stackedNow, stackedNow);
