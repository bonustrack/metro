import { useSyncExternalStore } from 'react';
import { isOnline, subscribeOnline } from '@metro-labs/client/api/connection';

export const useOnline = (): boolean => useSyncExternalStore(subscribeOnline, isOnline, isOnline);
