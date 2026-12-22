import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));

const script = `
import assert from 'node:assert/strict';
import { mock } from 'bun:test';

const platform = process.env.TEST_PLATFORM;
const mode = process.env.TEST_MODE;
const apiVersion = platform === 'ios' ? '18.0' : (mode === 'android-auto' || mode === 'android-14-upgrade' ? 34 : 33);

const listeners = new Map();
const started = [];
const downloads = [];
let stopped = 0;

function emit(name, payload) {
  for (const fn of listeners.get(name) ?? []) fn(payload);
}

const fakeModule = {
  supportsOnDeviceRecognition: () => mode !== 'unsupported',
  getSupportedLocales: async () => {
    if (mode === 'android-old') return { locales: [], installedLocales: [] };
    if (platform === 'ios') return { locales: ['en_US', 'fr_FR', 'es_ES'], installedLocales: ['en_US', 'fr_FR', 'es_ES'] };
    if (mode === 'android-auto') return { locales: ['en-US', 'fr-FR', 'de-DE'], installedLocales: ['en-US', 'fr-FR'] };
    return { locales: ['en-US', 'fr-FR', 'de-DE'], installedLocales: ['en-US'] };
  },
  requestPermissionsAsync: async () => ({ granted: mode !== 'denied', restricted: false }),
  androidTriggerOfflineModelDownload: async ({ locale }) => {
    downloads.push(locale);
    if (mode === 'android-dialog') return { status: 'opened_dialog', message: 'opened' };
    return { status: 'download_success', message: 'ok' };
  },
  getStateAsync: async () => 'inactive',
  addListener: (name, fn) => {
    const set = listeners.get(name) ?? new Set();
    set.add(fn);
    listeners.set(name, set);
    return { remove: () => { set.delete(fn); } };
  },
  start: (options) => { started.push(options); },
  stop: () => { stopped += 1; },
  abort: () => {},
};

mock.module('react-native', () => ({ Platform: { OS: platform, Version: apiVersion } }));
mock.module('expo', () => ({
  requireOptionalNativeModule: () => (mode === 'missing' ? null : fakeModule),
}));

const mod = await import('./src/lib/chat-speech.ts');
const detected = await mod.detectLocalSpeech();

if (mode === 'missing' || mode === 'unsupported' || mode === 'android-old') {
  assert.equal(detected, null);
  process.exit(0);
}

assert.ok(detected !== null);
assert.ok(detected.langs.includes('en-US'));
assert.ok(detected.langs.includes('fr-FR'));
assert.equal(detected.autoDetect, mode === 'android-auto');

const phases = [];
const transcripts = [];
const levels = [];
const detectedLangs = [];
const errors = [];
let ended = 0;

const targetLang = mode === 'android-auto' ? 'auto' : (platform === 'android' ? 'fr-FR' : 'en-US');
const session = mod.startLocalSpeech(
  targetLang,
  {
    onTranscript: (next) => { transcripts.push(next); },
    onLevels: (next) => { levels.push(next); },
    onDetectedLang: (lang) => { detectedLangs.push(lang); },
    onError: (msg) => { errors.push(msg); },
    onEnd: () => { ended += 1; },
  },
  (phase) => { phases.push(phase); },
);

await new Promise((resolve) => { setTimeout(resolve, 40); });

if (mode === 'android-dialog') {
  assert.deepEqual(downloads, ['fr-FR']);
  assert.equal(started.length, 0);
  assert.equal(ended, 1);
  assert.ok(errors[0]?.includes('Finish downloading'));
  process.exit(0);
}

if (platform === 'android' && mode !== 'android-auto') {
  assert.deepEqual(downloads, ['fr-FR']);
} else {
  assert.deepEqual(downloads, []);
}

assert.deepEqual(phases, ['preparing', 'listening']);
assert.equal(started.length, 1);
assert.equal(started[0].requiresOnDeviceRecognition, true);
assert.equal(started[0].continuous, true);
assert.equal(started[0].interimResults, true);

if (mode === 'android-auto') {
  const allowed = started[0].androidIntentOptions?.EXTRA_LANGUAGE_SWITCH_ALLOWED_LANGUAGES;
  assert.equal(started[0].androidIntentOptions?.EXTRA_ENABLE_LANGUAGE_SWITCH, 'balanced');
  assert.deepEqual([...allowed].sort(), ['en-US', 'fr-FR']);
  assert.equal(started[0].lang, allowed[0]);
  emit('languagedetection', { detectedLanguage: 'fr-FR', confidence: 0.9, topLocaleAlternatives: ['fr-FR'] });
  assert.deepEqual(detectedLangs, ['fr-FR']);
} else {
  assert.equal(started[0].lang, targetLang);
  assert.equal(started[0].androidIntentOptions, undefined);
  emit('languagedetection', { detectedLanguage: 'fr-FR', confidence: 0.9, topLocaleAlternatives: ['fr-FR'] });
  assert.deepEqual(detectedLangs, []);
}

if (mode === 'android-14-upgrade') {
  assert.equal(mod.cachedLocalSpeech()?.autoDetect, true);
}

emit('volumechange', { value: 8 });
assert.equal(levels.length, 1);
assert.ok(levels[0].at(-1) > 0.8);

emit('result', { isFinal: false, results: [{ transcript: 'Hello' }] });
emit('result', { isFinal: true, results: [{ transcript: 'Hello world.' }] });
emit('result', { isFinal: false, results: [{ transcript: 'Testing' }] });
assert.deepEqual(transcripts, [
  { finalText: '', interimText: 'Hello' },
  { finalText: 'Hello world.', interimText: '' },
  { finalText: 'Hello world.', interimText: 'Testing' },
]);

session.stop();
assert.equal(stopped, 1);
assert.equal(ended, 1);
assert.deepEqual(errors, []);
`;

test.each([
  ['ios', 'ok'],
  ['android', 'ok'],
  ['android', 'android-auto'],
  ['android', 'android-14-upgrade'],
  ['android', 'android-dialog'],
  ['android', 'android-old'],
  ['ios', 'unsupported'],
  ['android', 'missing'],
] as const)('%s (%s): native on-device speech recognition lifecycle', (platform, mode) => {
  const result = Bun.spawnSync([process.execPath, '--eval', script], {
    cwd,
    env: { ...process.env, TEST_PLATFORM: platform, TEST_MODE: mode },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 15_000,
  });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
});
