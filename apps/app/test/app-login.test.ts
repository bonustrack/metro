import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));

const check = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const accessToken = [b64({ alg: 'RS256' }), b64({ sub: 'user_1', sid: 'session_1', org_id: 'org_01STAGELABS0', role: 'member', exp: 4102444800 }), 'sig'].join('.');
const account = { accessToken, refreshToken: 'rt', organization: 'org_01STAGELABS0', role: 'member', user: { id: 'user_1' } };
const opened = [];
let answer = '#/auth/handoff-code-0123456789';
mock.module('react-native', () => ({ Platform: { OS: 'android' } }));
mock.module('expo-router', () => ({ router: { push: () => undefined, replace: () => undefined } }));
mock.module('expo/fetch', () => ({ fetch: globalThis.fetch }));
mock.module('expo-application', () => ({ applicationId: 'box.metro' }));
mock.module('expo-crypto', () => ({ CryptoDigestAlgorithm: {}, CryptoEncoding: {}, digestStringAsync: () => Promise.resolve('digest'), getRandomBytes: (size) => new Uint8Array(size) }));
mock.module('expo-web-browser', () => ({
  openAuthSessionAsync: (_url, returnTo) => {
    opened.push(returnTo);
    return Promise.resolve({ type: 'success', url: returnTo + answer });
  },
}));
globalThis.fetch = () => Promise.resolve(Response.json(account));

const { prepareLocation, noteRouteHash } = await import('./src/lib/location.js');
const { appLogin } = await import('./src/lib/app-login.js');
const { configurePlatform, location, memoryKeyValue } = await import('@metro-labs/client/platform');
const { goToLogin } = await import('@metro-labs/client/auth/login-route');
configurePlatform({ kv: memoryKeyValue(), tabKv: memoryKeyValue() });
prepareLocation();

const signInAt = async (hash) => {
  noteRouteHash(hash);
  goToLogin();
  assert.ok(location().hash().startsWith('#/login'));
  await appLogin('google', 'login');
  return location().hash();
};
assert.equal(await signInAt('#/connect/grant0000001'), '#/connect/grant0000001');
assert.equal(await signInAt('#/'), '#/');
answer = '#/login?refused=not_a_member';
assert.equal(await signInAt('#/connect/grant0000001'), '#/login?refused=not_a_member');
assert.deepEqual(opened, ['metro://auth', 'metro://auth', 'metro://auth']);
`;

test('a sign-in in the phone app ends on the page that asked for it, as on the web', () => {
  const result = Bun.spawnSync([process.execPath, '--eval', check], { cwd, stdout: 'pipe', stderr: 'pipe', timeout: 10_000 });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
});
