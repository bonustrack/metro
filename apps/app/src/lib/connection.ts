import { AppState } from 'react-native';
import { onlineManager } from '@tanstack/react-query';
import { checkConnection, isOnline, subscribeOnline, watchConnection } from '@metro-labs/client/api/connection';
import { logError } from './log.js';
import { WEB } from './style.js';

const check = (): void => {
  checkConnection().catch(logError('connection'));
};

function onNetworkChange(): () => void {
  if (WEB) {
    window.addEventListener('online', check);
    window.addEventListener('offline', check);
    return () => {
      window.removeEventListener('online', check);
      window.removeEventListener('offline', check);
    };
  }
  const watch = AppState.addEventListener('change', (state) => {
    if (state === 'active') check();
  });
  return () => {
    watch.remove();
  };
}

export function followConnection(): () => void {
  onlineManager.setEventListener((setOnline) =>
    subscribeOnline(() => {
      setOnline(isOnline());
    }),
  );
  const leaveNetwork = onNetworkChange();
  const leaveWatch = watchConnection();
  return () => {
    leaveNetwork();
    leaveWatch();
  };
}
