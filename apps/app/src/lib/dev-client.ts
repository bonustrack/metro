import { Alert, Linking, Platform } from 'react-native';
import { channel, manifest, runtimeVersion } from 'expo-updates';
import { timeoutSignal } from '@metro-labs/client/platform';
import { filled, recordOf } from '@metro-labs/client/read';
import { isDevClient } from './app-kind.js';
import { logError } from './log.js';

const RELEASE = 'https://github.com/bonustrack/metro/releases/download/app-dev-client';
export const MAIN_RUNTIME_URL = `${RELEASE}/metro-dev-client.json`;
export const APP_APK = `${RELEASE}/metro.apk`;
export const DEV_CLIENT_APK = `${RELEASE}/metro-dev-client.apk`;
const MAIN_BRANCH = 'main';
const STORE_CHANNEL = 'production';

export const OLD_DEV_CLIENT_TITLE = 'New version of the app';
export const OLD_DEV_CLIENT_TEXT = 'Metro now needs a newer app on this phone, so this one shows an older version. Install the new one, then open the app again.';

export function canCheckApk(): boolean {
  return Platform.OS === 'android' && runtimeVersion !== null && channel !== STORE_CHANNEL && filled(recordOf(recordOf(manifest).metadata).branchName) === MAIN_BRANCH;
}

export async function installApk(): Promise<void> {
  if (!canCheckApk()) return;
  await Linking.openURL(isDevClient() ? DEV_CLIENT_APK : APP_APK);
}

async function newerApk(): Promise<boolean | null> {
  if (!canCheckApk()) return false;
  const response = await fetch(MAIN_RUNTIME_URL, { cache: 'no-store', signal: timeoutSignal(10_000) });
  if (!response.ok) throw new Error(`metro-dev-client.json answered ${String(response.status)}`);
  const published: unknown = await response.json();
  const mainRuntime = filled(recordOf(published).runtime);
  return mainRuntime === null ? null : mainRuntime !== runtimeVersion;
}

export async function apkUpdateAvailable(): Promise<boolean> {
  const available = await newerApk();
  if (available === null) throw new Error('Missing Android runtime');
  return available;
}

export async function checkDevClient(): Promise<void> {
  if (await newerApk() !== true) return;
  Alert.alert(OLD_DEV_CLIENT_TITLE, OLD_DEV_CLIENT_TEXT, [
    { text: 'Later', style: 'cancel' },
    { text: 'Install', onPress: () => { installApk().catch(logError('dev-client.install')); } },
  ]);
}
