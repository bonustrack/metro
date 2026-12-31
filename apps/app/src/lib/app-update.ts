import { AppState, type AppStateStatus } from 'react-native';
import { checkForUpdateAsync, fetchUpdateAsync, isEnabled, reloadAsync } from 'expo-updates';
import { isDevClient } from './app-kind.js';
import { logError } from './log.js';

export const CHECK_EVERY_MS = 5 * 60_000;
export const AWAY_MS = 60_000;

interface Follow {
  ready: boolean;
  checkedAt: number;
  leftAt: number | null;
}

export async function appUpdateAvailable(): Promise<boolean> {
  return (await checkForUpdateAsync()).isAvailable;
}

export async function applyAppUpdate(pending: boolean): Promise<void> {
  if (!pending && !(await fetchUpdateAsync()).isNew) throw new Error('No new app update was downloaded.');
  await reloadAsync();
}

async function download(follow: Follow): Promise<void> {
  if (!(await appUpdateAvailable())) return;
  const fetched = await fetchUpdateAsync();
  if (fetched.isNew) follow.ready = true;
}

function back(follow: Follow, now: number): void {
  const away = follow.leftAt === null ? 0 : now - follow.leftAt;
  follow.leftAt = null;
  if (follow.ready && away >= AWAY_MS) {
    reloadAsync().catch(logError('app-update.reload'));
    return;
  }
  if (follow.ready || now - follow.checkedAt < CHECK_EVERY_MS) return;
  follow.checkedAt = now;
  download(follow).catch(logError('app-update'));
}

export function followAppUpdates(now: () => number = Date.now): () => void {
  if (!isEnabled || isDevClient()) return () => undefined;
  const follow: Follow = { ready: false, checkedAt: now(), leftAt: null };
  const watch = AppState.addEventListener('change', (state: AppStateStatus) => {
    if (state === 'active') back(follow, now());
    else follow.leftAt ??= now();
  });
  return () => {
    watch.remove();
  };
}
