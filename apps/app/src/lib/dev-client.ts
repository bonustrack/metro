import { AppState, Linking, Platform } from 'react-native';
import { channel, manifest, runtimeVersion } from 'expo-updates';
import { timeoutSignal } from '@metro-labs/client/platform';
import { filled, recordOf } from '@metro-labs/client/read';
import { isDevClient } from './app-kind.js';
import { CHECK_EVERY_MS } from './app-update.js';
import { logError } from './log.js';

const RELEASE = 'https://github.com/bonustrack/metro/releases/download/app-dev-client';
const published = (): string => `${RELEASE}/${isDevClient() ? 'metro-dev-client' : 'metro'}`;
const MAIN_BRANCH = 'main';
const STORE_CHANNEL = 'production';

export function canCheckApk(): boolean {
  return Platform.OS === 'android' && runtimeVersion !== null && channel !== STORE_CHANNEL && filled(recordOf(recordOf(manifest).metadata).branchName) === MAIN_BRANCH;
}

export async function installApk(): Promise<void> {
  if (!canCheckApk()) return;
  await Linking.openURL(`${published()}.apk`);
}

async function newerApk(): Promise<boolean | null> {
  if (!canCheckApk()) return false;
  const response = await fetch(`${published()}.json`, { cache: 'no-store', signal: timeoutSignal(10_000) });
  if (!response.ok) throw new Error(`The app release answered ${String(response.status)}`);
  const mainRuntime = filled(recordOf(await response.json()).runtime);
  return mainRuntime === null ? null : mainRuntime !== runtimeVersion;
}

export async function apkUpdateAvailable(): Promise<boolean> {
  const available = await newerApk();
  if (available === null) throw new Error('Missing Android runtime');
  return available;
}

export function followNewApk(found: () => void, now: () => number = Date.now): () => void {
  if (!canCheckApk()) return () => undefined;
  let checkedAt = now();
  const check = (): void => {
    checkedAt = now();
    newerApk()
      .then((newer) => { if (newer === true) found(); })
      .catch(logError('dev-client'));
  };
  check();
  const watch = AppState.addEventListener('change', (state) => {
    if (state === 'active' && now() - checkedAt >= CHECK_EVERY_MS) check();
  });
  return () => {
    watch.remove();
  };
}
