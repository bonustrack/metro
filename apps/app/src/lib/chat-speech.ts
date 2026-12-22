import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import type { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import {
  joinSpeech,
  nativeSpeechInfo,
  shiftWaveformLevel,
  speechErrorMessage,
  speechLanguageCandidates,
  WAVEFORM_IDLE,
  type DictationPhase,
  type LocalSpeechInfo,
  type SpeechSession,
  type SpeechSessionCallbacks,
} from './chat-dictation.js';

type NativeSpeechModule = typeof ExpoSpeechRecognitionModule;

interface NativeSubscription {
  remove: () => void;
}

interface NativeSessionState {
  mod: NativeSpeechModule;
  lang: string;
  callbacks: SpeechSessionCallbacks;
  closed: boolean;
  ended: boolean;
  committed: string;
  interim: string;
  levels: readonly number[];
  subs: NativeSubscription[];
}

const DOWNLOAD_HINT_MS = 250;
const RESET_WAIT_MS = 80;
const VOLUME_INTERVAL_MS = 60;

let resolvedCache = false;
let cachedInfo: LocalSpeechInfo | null = null;
let detectPromise: Promise<LocalSpeechInfo | null> | null = null;

function nativeSpeechModule(): NativeSpeechModule | null {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return null;
  try {
    return requireOptionalNativeModule<NativeSpeechModule>('ExpoSpeechRecognition');
  } catch {
    return null;
  }
}

function intlLocale(): string | null {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().locale;
    return resolved === '' ? null : resolved;
  } catch {
    return null;
  }
}

function pushString(target: string[], value: unknown): void {
  if (typeof value === 'string' && value !== '') target.push(value);
}

function deviceLocales(): string[] {
  const out: string[] = [];
  pushString(out, intlLocale());
  if (typeof navigator === 'undefined') return out;
  if (Array.isArray(navigator.languages)) {
    for (const item of navigator.languages as readonly unknown[]) pushString(out, item);
  }
  pushString(out, navigator.language);
  return out;
}

async function runDetection(): Promise<LocalSpeechInfo | null> {
  const mod = nativeSpeechModule();
  if (mod === null) return null;
  try {
    if (!mod.supportsOnDeviceRecognition()) return null;
    const supported = await mod.getSupportedLocales({});
    const preferred = speechLanguageCandidates(deviceLocales());
    return nativeSpeechInfo(supported.locales, supported.installedLocales, preferred);
  } catch {
    return null;
  }
}

export function cachedLocalSpeech(): LocalSpeechInfo | null {
  return cachedInfo;
}

export function detectLocalSpeech(): Promise<LocalSpeechInfo | null> {
  if (resolvedCache) return Promise.resolve(cachedInfo);
  detectPromise ??= runDetection().then((info) => {
    cachedInfo = info;
    resolvedCache = true;
    return info;
  });
  return detectPromise;
}

async function isAndroidLocaleInstalled(mod: NativeSpeechModule, lang: string): Promise<boolean> {
  try {
    const supported = await mod.getSupportedLocales({});
    const target = lang.toLowerCase();
    return supported.installedLocales.some((entry) => entry.replace(/_/gu, '-').toLowerCase() === target);
  } catch {
    return false;
  }
}

async function ensureAndroidModel(
  mod: NativeSpeechModule,
  lang: string,
  onPhase: (phase: Exclude<DictationPhase, 'idle'>) => void,
  isClosed: () => boolean,
): Promise<string | null> {
  if (cachedInfo?.installed.has(lang) === true) return null;
  if (await isAndroidLocaleInstalled(mod, lang)) {
    cachedInfo?.installed.add(lang);
    return null;
  }
  const hint = setTimeout(() => {
    if (!isClosed()) onPhase('downloading');
  }, DOWNLOAD_HINT_MS);
  try {
    const result = await mod.androidTriggerOfflineModelDownload({ locale: lang });
    clearTimeout(hint);
    if (result.status === 'download_success') {
      cachedInfo?.installed.add(lang);
      return null;
    }
    if (result.status === 'opened_dialog') return 'Finish downloading the speech model, then tap Dictate again.';
    return 'Speech model download scheduled. Tap Dictate again once it finishes.';
  } catch {
    clearTimeout(hint);
    return 'Could not install the on-device speech model.';
  }
}

async function ensureNativeReady(
  mod: NativeSpeechModule,
  lang: string,
  onPhase: (phase: Exclude<DictationPhase, 'idle'>) => void,
  isClosed: () => boolean,
): Promise<string | null> {
  try {
    const perm = await mod.requestPermissionsAsync();
    if (!perm.granted) {
      return perm.restricted === true
        ? 'Speech recognition is restricted on this device.'
        : 'Microphone access is blocked. Allow microphone permission to dictate.';
    }
  } catch {
    return 'Microphone access is blocked. Allow microphone permission to dictate.';
  }
  if (Platform.OS === 'android') return ensureAndroidModel(mod, lang, onPhase, isClosed);
  return null;
}

async function waitUntilInactive(mod: NativeSpeechModule): Promise<void> {
  if (typeof mod.getStateAsync !== 'function') return;
  try {
    const current = await mod.getStateAsync();
    if (current === 'inactive') return;
    mod.abort();
    await new Promise((resolve) => { setTimeout(resolve, RESET_WAIT_MS); });
  } catch {
    return;
  }
}

function clearListeners(state: NativeSessionState): void {
  for (const sub of state.subs) sub.remove();
  state.subs = [];
}

function finishSession(state: NativeSessionState): void {
  clearListeners(state);
  if (!state.ended) {
    state.ended = true;
    state.callbacks.onEnd();
  }
}

function failSession(state: NativeSessionState, message: string): void {
  state.closed = true;
  state.callbacks.onError(message);
  finishSession(state);
}

function attachListeners(state: NativeSessionState): void {
  const { mod } = state;
  state.subs = [
    mod.addListener('result', (event) => {
      if (state.closed) return;
      const part = event.results[0]?.transcript?.trim() ?? '';
      if (part === '') return;
      if (event.isFinal) {
        state.committed = joinSpeech(state.committed, part);
        state.interim = '';
      } else {
        state.interim = part;
      }
      state.callbacks.onTranscript({ finalText: state.committed, interimText: state.interim });
    }),
    mod.addListener('volumechange', (event) => {
      if (state.closed) return;
      state.levels = shiftWaveformLevel(state.levels, event.value);
      state.callbacks.onLevels(state.levels);
    }),
    mod.addListener('error', (event) => {
      if (state.closed) return;
      if (event.error === 'service-not-allowed' || event.error === 'language-not-supported') {
        cachedInfo?.installed.delete(state.lang);
      }
      const message = speechErrorMessage(event.error);
      if (message !== null) failSession(state, message);
    }),
    mod.addListener('end', () => {
      if (state.closed) return;
      state.closed = true;
      finishSession(state);
    }),
  ];
}

function haltSession(state: NativeSessionState, mode: 'stop' | 'abort'): void {
  if (state.closed) return;
  state.closed = true;
  clearListeners(state);
  try {
    if (mode === 'abort') state.mod.abort();
    else state.mod.stop();
  } catch {
    finishSession(state);
    return;
  }
  finishSession(state);
}

async function beginSession(
  state: NativeSessionState,
  onPhase: (phase: Exclude<DictationPhase, 'idle'>) => void,
): Promise<void> {
  const readyError = await ensureNativeReady(state.mod, state.lang, onPhase, () => state.closed);
  if (state.closed) {
    finishSession(state);
    return;
  }
  if (readyError !== null) {
    failSession(state, readyError);
    return;
  }
  await waitUntilInactive(state.mod);
  if (state.closed) {
    finishSession(state);
    return;
  }
  attachListeners(state);
  onPhase('listening');
  try {
    state.mod.start({
      lang: state.lang,
      interimResults: true,
      continuous: true,
      requiresOnDeviceRecognition: true,
      addsPunctuation: true,
      iosTaskHint: 'dictation',
      volumeChangeEventOptions: { enabled: true, intervalMillis: VOLUME_INTERVAL_MS },
    });
  } catch {
    failSession(state, 'On-device speech recognition could not start.');
  }
}

export function startLocalSpeech(
  lang: string,
  callbacks: SpeechSessionCallbacks,
  onPhase: (phase: Exclude<DictationPhase, 'idle'>) => void,
): SpeechSession {
  const mod = nativeSpeechModule();
  if (mod === null) {
    callbacks.onError('On-device dictation is not available on this device.');
    callbacks.onEnd();
    return { stop: () => undefined, abort: () => undefined };
  }
  const state: NativeSessionState = {
    mod,
    lang,
    callbacks,
    closed: false,
    ended: false,
    committed: '',
    interim: '',
    levels: WAVEFORM_IDLE,
    subs: [],
  };
  onPhase('preparing');
  beginSession(state, onPhase).catch(() => {
    if (!state.closed) failSession(state, 'On-device speech recognition could not start.');
  });
  return {
    stop: () => { haltSession(state, 'stop'); },
    abort: () => { haltSession(state, 'abort'); },
  };
}
