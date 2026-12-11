import { Alert, Linking, Platform } from 'react-native';
import { manifest, runtimeVersion } from 'expo-updates';
import { filled, recordOf } from '@metro-labs/client/read';
import { logError } from './log.js';

const RELEASE = 'https://github.com/bonustrack/metro/releases/download/app-dev-client';
export const MAIN_RUNTIME_URL = `${RELEASE}/metro-dev-client.json`;
export const DEV_CLIENT_APK = `${RELEASE}/metro-dev-client.apk`;
const MAIN_BRANCH = 'main';

export const OLD_DEV_CLIENT_TITLE = 'New dev client';
export const OLD_DEV_CLIENT_TEXT = 'Main now needs a newer Metro dev client, so this one shows an older version of the app. Install the new one, then open the app again.';

function install(): void {
  Linking.openURL(DEV_CLIENT_APK).catch(logError('dev-client.install'));
}

export async function checkDevClient(): Promise<void> {
  if (Platform.OS !== 'android' || runtimeVersion === null) return;
  if (filled(recordOf(recordOf(manifest).metadata).branchName) !== MAIN_BRANCH) return;
  const response = await fetch(MAIN_RUNTIME_URL);
  if (!response.ok) throw new Error(`metro-dev-client.json answered ${String(response.status)}`);
  const published: unknown = await response.json();
  const mainRuntime = filled(recordOf(published).runtime);
  if (mainRuntime === null || mainRuntime === runtimeVersion) return;
  Alert.alert(OLD_DEV_CLIENT_TITLE, OLD_DEV_CLIENT_TEXT, [
    { text: 'Later', style: 'cancel' },
    { text: 'Install', onPress: install },
  ]);
}
