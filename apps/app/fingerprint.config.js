const fs = require('node:fs');
const path = require('node:path');

const googleServices = (process.env.GOOGLE_SERVICES_JSON || '').trim();

const STORE = '../../node_modules/.bun';
const STORE_SUFFIX = /(node_modules\/\.bun\/[^/]+@[^/+]+)\+[0-9a-f]+(?=\/)/g;
const PATCHES = path.resolve(__dirname, '../../patches');
const NATIVE_PATCH = /^\+\+\+ b\/(android|ios)\//m;

function nativePatches() {
  return fs
    .readdirSync(PATCHES)
    .filter((name) => name.endsWith('.patch'))
    .sort()
    .map((name) => ({ name, contents: fs.readFileSync(path.join(PATCHES, name), 'utf8') }))
    .filter(({ contents }) => NATIVE_PATCH.test(contents))
    .map(({ name, contents }) => ({ type: 'contents', id: `nativePatch:${name}`, contents, reasons: ['nativePatch'] }));
}

const APP = { name: 'Metro', id: 'box.metro', scheme: 'metro' };
const DEV_CLIENT = { id: 'box.metro.dev', scheme: 'metro-dev' };

function asApp(config) {
  if (config.android?.package !== DEV_CLIENT.id) return;
  config.name = APP.name;
  config.scheme = APP.scheme;
  config.android.package = APP.id;
  if (config.ios?.bundleIdentifier === DEV_CLIENT.id) config.ios.bundleIdentifier = APP.id;
  for (const filter of config.android.intentFilters ?? []) {
    for (const data of filter.data ?? []) if (data.scheme === DEV_CLIENT.scheme) data.scheme = APP.scheme;
  }
}

module.exports = {
  ignorePaths: [`${STORE}/**`, ...(googleServices === '' ? [] : [path.relative(__dirname, path.resolve(__dirname, googleServices))])],
  extraSources: nativePatches(),
  fileHookTransform(source, chunk) {
    if (source.type !== 'contents' || chunk === null) return chunk;
    if (source.id.includes('AutolinkingConfig:')) return chunk.toString().replace(STORE_SUFFIX, '$1');
    if (source.id !== 'expoConfig') return chunk;
    const config = JSON.parse(chunk.toString());
    delete config.extra?.gitHash;
    delete config.extra?.commitTime;
    delete config.extra?.buildProfile;
    delete config.experiments;
    asApp(config);
    return JSON.stringify(config);
  },
};
