const { execSync } = require('node:child_process');

function git(args) {
  try {
    return execSync(`git ${args}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function gitHash() {
  const fromEnv = process.env.EAS_BUILD_GIT_COMMIT_HASH || process.env.GIT_COMMIT;
  if (fromEnv) return fromEnv;
  return git('rev-parse HEAD') || 'dev';
}

function commitTime() {
  return process.env.GIT_COMMIT_TIME || git('show -s --format=%cI HEAD');
}

const EAS_PROJECT_ID = '51aa82e1-6457-4e12-a9c2-30def4397e20';

const UPDATES_URL = `https://u.expo.dev/${EAS_PROJECT_ID}`;

const IS_PROD = process.env.APP_VARIANT === 'prod';

const variant = IS_PROD
  ? { name: 'Metro', id: 'box.metro', scheme: 'metro' }
  : { name: 'Metro Dev', id: 'box.metro.dev', scheme: 'metro-dev' };

const BACKGROUND = '#0e0f10';

const BLOCKED_PERMISSIONS = ['CAMERA', 'READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE', 'SYSTEM_ALERT_WINDOW'].map((name) => `android.permission.${name}`);

const GOOGLE_SERVICES_JSON = (process.env.GOOGLE_SERVICES_JSON || '').trim();

const config = {
  name: variant.name,
  slug: 'metro-app',
  scheme: variant.scheme,
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  runtimeVersion: { policy: 'fingerprint' },
  experiments: { reactCompiler: true },
  ...(EAS_PROJECT_ID === ''
    ? {}
    : {
        updates: {
          enabled: true,
          checkAutomatically: 'ON_LOAD',
          fallbackToCacheTimeout: 0,
          url: UPDATES_URL,
        },
      }),
  ios: {
    supportsTablet: true,
    bundleIdentifier: variant.id,
    config: { usesNonExemptEncryption: false },
  },
  android: {
    package: variant.id,
    ...(GOOGLE_SERVICES_JSON === '' ? {} : { googleServicesFile: GOOGLE_SERVICES_JSON }),
    versionCode: 1,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: BACKGROUND,
    },
    predictiveBackGestureEnabled: false,
    softwareKeyboardLayoutMode: 'resize',
    allowBackup: false,
    blockedPermissions: BLOCKED_PERMISSIONS,
    intentFilters: [
      {
        action: 'VIEW',
        data: [{ scheme: variant.scheme }],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  web: {
    bundler: 'metro',
    output: 'single',
    favicon: './assets/favicon.png',
  },
  plugins: [
    ...(EAS_PROJECT_ID === '' ? [] : [['expo-dev-client', { defaultLaunchURL: `${UPDATES_URL}?channel-name=main` }]]),
    'expo-router',
    'expo-secure-store',
    'expo-font',
    'expo-web-browser',
    [
      'expo-speech-recognition',
      {
        microphonePermission: 'Allow $(PRODUCT_NAME) to use the microphone for voice dictation.',
        speechRecognitionPermission: 'Allow $(PRODUCT_NAME) to use on-device speech recognition for voice dictation.',
        androidSpeechServicePackages: ['com.google.android.googlequicksearchbox', 'com.google.android.as'],
      },
    ],
    ['expo-notifications', { icon: './assets/splash-icon-dark.png', defaultChannel: 'approvals' }],
    [
      'expo-splash-screen',
      {
        image: './assets/splash-icon.png',
        resizeMode: 'contain',
        imageWidth: 120,
        backgroundColor: '#ffffff',
        dark: { image: './assets/splash-icon-dark.png', backgroundColor: BACKGROUND },
      },
    ],
    [
      'expo-build-properties',
      {
        android: { compileSdkVersion: 36, targetSdkVersion: 36 },
      },
    ],
  ],
  extra: {
    router: {},
    ...(EAS_PROJECT_ID === '' ? {} : { eas: { projectId: EAS_PROJECT_ID } }),
    gitHash: gitHash(),
    commitTime: commitTime(),
    buildProfile: process.env.EAS_BUILD_PROFILE || 'dev',
  },
  owner: 'bonustrack',
};

module.exports = { expo: config };
