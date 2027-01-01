import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));

const check = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const scene = JSON.parse(process.env.TEST_SCENE);
const opened = [];
const fetched = [];
let listener = null;
mock.module('react-native', () => ({
  Platform: { OS: scene.platform },
  AppState: { addEventListener: (_name, heard) => { listener = heard; return { remove: () => { listener = null; } }; } },
  Linking: { openURL: (url) => { opened.push(url); return Promise.resolve(); } },
}));
const unused = () => Promise.reject(new Error('not used here'));
mock.module('expo-updates', () => ({ channel: scene.channel, runtimeVersion: scene.runtime, manifest: scene.manifest, isEnabled: true, checkForUpdateAsync: unused, fetchUpdateAsync: unused, reloadAsync: unused }));
mock.module('expo-application', () => ({ applicationId: scene.app }));
globalThis.fetch = (url) => {
  fetched.push(String(url));
  return Promise.resolve(new Response(JSON.stringify(scene.published), { status: scene.status }));
};
globalThis.__DEV__ = false;

const { apkUpdateAvailable, canCheckApk, followNewApk, installApk } = await import('./src/lib/dev-client.js');
const file = 'https://github.com/bonustrack/metro/releases/download/app-dev-client/' + (scene.app === 'box.metro.dev' ? 'metro-dev-client' : 'metro');
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
assert.equal(canCheckApk(), scene.reads);
if (scene.fails) await assert.rejects(apkUpdateAvailable());
else assert.equal(await apkUpdateAvailable(), scene.offers);
assert.deepEqual(fetched.splice(0), scene.reads ? [file + '.json'] : []);
await installApk();
assert.deepEqual(opened, scene.reads ? [file + '.apk'] : []);

let clock = 0;
let found = 0;
const stop = followNewApk(() => { found += 1; }, () => clock);
await settle();
assert.equal(found, scene.offers ? 1 : 0);
assert.equal(listener !== null, scene.reads);
clock = 60_000;
listener?.('active');
assert.equal(fetched.length, scene.reads ? 1 : 0);
clock = 6 * 60_000;
listener?.('background');
assert.equal(fetched.length, scene.reads ? 1 : 0);
listener?.('active');
await settle();
assert.equal(fetched.length, scene.reads ? 2 : 0);
stop();
assert.equal(listener, null);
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
  offers: boolean;
  fails: boolean;
}

const MAIN = { metadata: { branchName: 'main', updateGroup: 'group' } };
const base: Scene = { app: 'box.metro', channel: 'main', platform: 'android', runtime: 'runtime-old', manifest: MAIN, published: { runtime: 'runtime-new', apk: 'metro-dev-client-1234567.apk' }, status: 200, reads: true, offers: false, fails: false };

const scenes: Record<string, Partial<Scene>> = {
  'an older app on main is offered the new one': { offers: true },
  'an older dev client on main is sent to the dev client file, never to the app': { app: 'box.metro.dev', offers: true },
  'the app from Google Play is never sent to a file outside Play': { channel: 'production', reads: false },
  'a dev client on main\'s runtime is not': { runtime: 'runtime-new' },
  'a branch preview is never compared with main': { manifest: { metadata: { branchName: 'feat_2fx', updateGroup: 'group' } }, reads: false },
  'an update without a branch, like an embedded one, is left alone': { manifest: {}, reads: false },
  'the web never checks': { platform: 'web', reads: false },
  'iOS never checks': { platform: 'ios', reads: false },
  'a failed read of main\'s runtime shows nothing': { status: 503, fails: true },
  'a dev client that knows no runtime shows nothing': { runtime: null, reads: false },
  'a file without a runtime shows nothing': { published: { apk: 'x.apk' }, fails: true },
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
