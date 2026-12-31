import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));

const check = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const scene = JSON.parse(process.env.TEST_SCENE);
const alerts = [];
const opened = [];
const fetched = [];
mock.module('react-native', () => ({
  Platform: { OS: scene.platform },
  Alert: { alert: (title, text, buttons) => alerts.push({ title, text, buttons }) },
  Linking: { openURL: (url) => { opened.push(url); return Promise.resolve(); } },
}));
mock.module('expo-updates', () => ({ channel: scene.channel, runtimeVersion: scene.runtime, manifest: scene.manifest }));
mock.module('expo-application', () => ({ applicationId: scene.app }));
globalThis.fetch = (url) => {
  fetched.push(String(url));
  return Promise.resolve(new Response(JSON.stringify(scene.published), { status: scene.status }));
};

const { apkUpdateAvailable, canCheckApk, checkDevClient, installApk, APP_APK, DEV_CLIENT_APK, MAIN_RUNTIME_URL, OLD_DEV_CLIENT_TITLE, OLD_DEV_CLIENT_TEXT } = await import('./src/lib/dev-client.js');
assert.equal(canCheckApk(), scene.reads);
if (scene.failure !== null || !scene.published.runtime) await assert.rejects(apkUpdateAvailable());
else assert.equal(await apkUpdateAvailable(), scene.alerts);
assert.deepEqual(fetched, scene.reads ? [MAIN_RUNTIME_URL] : []);
assert.deepEqual(alerts, []);
if (!scene.reads) await installApk();
assert.deepEqual(opened, []);
fetched.length = 0;
const failure = await checkDevClient().then(() => null, (err) => err.message);

assert.equal(failure, scene.failure);
assert.deepEqual(fetched, scene.reads ? [MAIN_RUNTIME_URL] : []);
if (!scene.alerts) {
  assert.deepEqual(alerts, []);
} else {
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].title, OLD_DEV_CLIENT_TITLE);
  assert.equal(alerts[0].text, OLD_DEV_CLIENT_TEXT);
  assert.deepEqual(alerts[0].buttons.map((button) => button.text), ['Later', 'Install']);
  alerts[0].buttons[1].onPress();
  assert.deepEqual(opened, [scene.app === 'box.metro.dev' ? DEV_CLIENT_APK : APP_APK]);
  assert.notEqual(APP_APK, DEV_CLIENT_APK);
}
`;

interface Scene {
  app: string;
  channel: string;
  platform: string;
  runtime: string | null;
  manifest: object;
  published: object;
  status: number;
  reads: boolean;
  alerts: boolean;
  failure: string | null;
}

const MAIN = { metadata: { branchName: 'main', updateGroup: 'group' } };
const base: Scene = { app: 'box.metro', channel: 'main', platform: 'android', runtime: 'runtime-old', manifest: MAIN, published: { runtime: 'runtime-new', apk: 'metro-dev-client-1234567.apk' }, status: 200, reads: true, alerts: false, failure: null };

const scenes: Record<string, Partial<Scene>> = {
  'an older app on main is told to install the new one': { alerts: true },
  'an older dev client on main is sent to the dev client file, never to the app': { app: 'box.metro.dev', alerts: true },
  'the app from Google Play is never sent to a file outside Play': { channel: 'production', reads: false },
  'a dev client on main\'s runtime is not': { runtime: 'runtime-new' },
  'a branch preview is never compared with main': { manifest: { metadata: { branchName: 'feat_2fx', updateGroup: 'group' } }, reads: false },
  'an update without a branch, like an embedded one, is left alone': { manifest: {}, reads: false },
  'the web never checks': { platform: 'web', reads: false },
  'iOS never checks': { platform: 'ios', reads: false },
  'a failed read of main\'s runtime shows nothing': { status: 503, failure: 'metro-dev-client.json answered 503' },
  'a dev client that knows no runtime shows nothing': { runtime: null, reads: false },
  'a file without a runtime shows nothing': { published: { apk: 'x.apk' } },
};

test.each(Object.entries(scenes))('%s', (_name, scene) => {
  const result = Bun.spawnSync([process.execPath, '--eval', check], {
    cwd,
    env: { ...process.env, TEST_SCENE: JSON.stringify({ ...base, ...scene }) },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 10_000,
  });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
});
