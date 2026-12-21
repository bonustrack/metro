import {
  dedupeByBaseLanguage,
  extractSpeechTranscript,
  fallbackWaveformLevels,
  joinSpeech,
  sampleWaveformLevels,
  smoothLevels,
  speechErrorMessage,
  speechLanguageCandidates,
  WAVEFORM_IDLE,
  type DictationPhase,
  type LocalSpeechInfo,
  type SpeechAvailability,
  type SpeechResultItemLike,
  type SpeechSession,
  type SpeechSessionCallbacks,
} from './chat-dictation.js';

interface LocalSpeechOptions {
  langs: string[];
  processLocally: boolean;
}

interface SpeechResultEventLike {
  readonly results: ArrayLike<SpeechResultItemLike>;
}

interface SpeechErrorEventLike {
  readonly error?: string;
}

interface LocalSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally: boolean;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onerror: ((event: SpeechErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: (track?: MediaStreamTrack) => void;
  stop: () => void;
  abort: () => void;
}

interface LocalSpeechConstructor {
  new (): LocalSpeechRecognition;
  available: (options: LocalSpeechOptions) => Promise<SpeechAvailability>;
  install: (options: LocalSpeechOptions) => Promise<boolean>;
}

interface AudioRig {
  stream: MediaStream | null;
  track: MediaStreamTrack | null;
  stop: () => void;
}

interface SessionState {
  ctor: LocalSpeechConstructor;
  lang: string;
  callbacks: SpeechSessionCallbacks;
  closed: boolean;
  ended: boolean;
  active: LocalSpeechRecognition | null;
  rig: AudioRig | null;
  restartTimer: ReturnType<typeof setTimeout> | null;
  committed: string;
  roundFinal: string;
  roundInterim: string;
  emptyRestarts: number;
}

const DOWNLOAD_HINT_MS = 250;
const LEVEL_STEP_MS = 45;
const RESTART_DELAY_MS = 80;
const MAX_EMPTY_RESTARTS = 3;

let resolvedCache = false;
let cachedInfo: LocalSpeechInfo | null = null;
let detectPromise: Promise<LocalSpeechInfo | null> | null = null;

function speechConstructor(): LocalSpeechConstructor | null {
  if (typeof window === 'undefined' || !window.isSecureContext) return null;
  const candidate: unknown = Reflect.get(window, 'SpeechRecognition');
  if (typeof candidate !== 'function') return null;
  const available: unknown = Reflect.get(candidate, 'available');
  const install: unknown = Reflect.get(candidate, 'install');
  if (typeof available !== 'function' || typeof install !== 'function') return null;
  return candidate as LocalSpeechConstructor;
}

async function probeLanguage(ctor: LocalSpeechConstructor, lang: string): Promise<SpeechAvailability> {
  try {
    return await ctor.available({ langs: [lang], processLocally: true });
  } catch {
    return 'unavailable';
  }
}

async function runDetection(): Promise<LocalSpeechInfo | null> {
  const ctor = speechConstructor();
  if (ctor === null) return null;
  const candidates = speechLanguageCandidates(navigator.languages, navigator.language);
  const statuses = await Promise.all(candidates.map(async (lang) => ({ lang, status: await probeLanguage(ctor, lang) })));
  const usable = statuses.filter((entry) => entry.status !== 'unavailable');
  const langs = dedupeByBaseLanguage(usable.map((entry) => entry.lang));
  if (langs.length === 0) return null;
  const installed = new Set(usable.filter((entry) => entry.status === 'available').map((entry) => entry.lang));
  return { langs, installed };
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

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : '';
}

async function ensureInstalled(
  ctor: LocalSpeechConstructor,
  lang: string,
  onPhase: (phase: Exclude<DictationPhase, 'idle'>) => void,
  isClosed: () => boolean,
): Promise<string | null> {
  if (cachedInfo?.installed.has(lang) === true) return null;
  const hint = setTimeout(() => {
    if (!isClosed()) onPhase('downloading');
  }, DOWNLOAD_HINT_MS);
  try {
    const ok = await ctor.install({ langs: [lang], processLocally: true });
    clearTimeout(hint);
    if (!ok) return 'Could not install the on-device speech model.';
    cachedInfo?.installed.add(lang);
    return null;
  } catch (err: unknown) {
    clearTimeout(hint);
    if (errorName(err) === 'NotAllowedError') return 'On-device speech model download was blocked.';
    return 'Could not install the on-device speech model.';
  }
}

function createAudioContext(): AudioContext | null {
  if (typeof AudioContext !== 'undefined') return new AudioContext();
  return null;
}

function startFallbackMeter(onLevels: (levels: readonly number[]) => void): () => void {
  let tick = 0;
  let levels = WAVEFORM_IDLE;
  const timer = setInterval(() => {
    tick += 1;
    levels = smoothLevels(levels, fallbackWaveformLevels(tick));
    onLevels(levels);
  }, LEVEL_STEP_MS);
  return () => { clearInterval(timer); };
}

function startAnalyserMeter(stream: MediaStream, onLevels: (levels: readonly number[]) => void): () => void {
  const ctx = createAudioContext();
  if (ctx === null) return startFallbackMeter(onLevels);
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.72;
  source.connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  let levels = WAVEFORM_IDLE;
  let lastAt = 0;
  let frame = 0;
  const draw = (now: number): void => {
    if (now - lastAt >= LEVEL_STEP_MS) {
      lastAt = now;
      analyser.getByteTimeDomainData(samples);
      levels = smoothLevels(levels, sampleWaveformLevels(samples));
      onLevels(levels);
    }
    frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(frame);
    source.disconnect();
    ctx.close().catch(() => undefined);
  };
}

async function openAudioRig(onLevels: (levels: readonly number[]) => void): Promise<{ rig: AudioRig | null; error: string | null }> {
  const devices = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
  if (devices === undefined || typeof devices.getUserMedia !== 'function') {
    return { rig: { stream: null, track: null, stop: startFallbackMeter(onLevels) }, error: null };
  }
  try {
    const stream = await devices.getUserMedia({ audio: true });
    const track = stream.getAudioTracks()[0] ?? null;
    const stopMeter = startAnalyserMeter(stream, onLevels);
    const stop = (): void => {
      stopMeter();
      for (const item of stream.getTracks()) item.stop();
    };
    return { rig: { stream, track, stop }, error: null };
  } catch (err: unknown) {
    const name = errorName(err);
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return { rig: null, error: speechErrorMessage('audio-capture') };
    return { rig: null, error: speechErrorMessage('not-allowed') };
  }
}

function startRecognitionInstance(rec: LocalSpeechRecognition, track: MediaStreamTrack | null): void {
  if (track !== null && track.readyState === 'live') {
    try {
      rec.start(track);
      return;
    } catch {
      rec.start();
      return;
    }
  }
  rec.start();
}

function finishSession(state: SessionState): void {
  if (state.restartTimer !== null) {
    clearTimeout(state.restartTimer);
    state.restartTimer = null;
  }
  state.rig?.stop();
  state.rig = null;
  state.active = null;
  if (!state.ended) {
    state.ended = true;
    state.callbacks.onEnd();
  }
}

function failSession(state: SessionState, message: string): void {
  state.closed = true;
  state.callbacks.onError(message);
  finishSession(state);
}

function handleRoundEnd(state: SessionState, rec: LocalSpeechRecognition): void {
  if (state.active !== rec) return;
  state.active = null;
  if (state.closed) {
    finishSession(state);
    return;
  }
  const roundText = joinSpeech(state.roundFinal, state.roundInterim);
  if (roundText !== '') {
    state.committed = joinSpeech(state.committed, roundText);
    state.callbacks.onTranscript({ finalText: state.committed, interimText: '' });
    state.emptyRestarts = 0;
  } else {
    state.emptyRestarts += 1;
    if (state.emptyRestarts > MAX_EMPTY_RESTARTS) {
      state.closed = true;
      finishSession(state);
      return;
    }
  }
  state.restartTimer = setTimeout(() => {
    state.restartTimer = null;
    launchRound(state);
  }, RESTART_DELAY_MS);
}

function launchRound(state: SessionState): void {
  if (state.closed) return;
  const rec = new state.ctor();
  rec.lang = state.lang;
  rec.continuous = true;
  rec.interimResults = true;
  rec.processLocally = true;
  state.roundFinal = '';
  state.roundInterim = '';
  state.active = rec;

  rec.onresult = (event) => {
    if (state.closed) return;
    const parsed = extractSpeechTranscript(event.results);
    state.roundFinal = parsed.finalText;
    state.roundInterim = parsed.interimText;
    if (state.roundFinal !== '' || state.roundInterim !== '') state.emptyRestarts = 0;
    state.callbacks.onTranscript({ finalText: joinSpeech(state.committed, state.roundFinal), interimText: state.roundInterim });
  };
  rec.onerror = (event) => {
    if (state.closed) return;
    if (event.error === 'service-not-allowed') cachedInfo?.installed.delete(state.lang);
    const message = speechErrorMessage(event.error ?? '');
    if (message !== null) failSession(state, message);
  };
  rec.onend = () => { handleRoundEnd(state, rec); };

  try {
    startRecognitionInstance(rec, state.rig?.track ?? null);
  } catch {
    failSession(state, 'On-device speech recognition could not start.');
  }
}

function haltSession(state: SessionState, mode: 'stop' | 'abort'): void {
  if (state.closed) return;
  state.closed = true;
  const rec = state.active;
  state.active = null;
  if (rec !== null) {
    try {
      if (mode === 'abort') rec.abort();
      else rec.stop();
    } catch {
      finishSession(state);
      return;
    }
  }
  finishSession(state);
}

async function beginSession(
  state: SessionState,
  installTask: Promise<string | null>,
  onPhase: (phase: Exclude<DictationPhase, 'idle'>) => void,
): Promise<void> {
  const installError = await installTask;
  if (state.closed) {
    finishSession(state);
    return;
  }
  if (installError !== null) {
    failSession(state, installError);
    return;
  }
  const opened = await openAudioRig(state.callbacks.onLevels);
  if (state.closed) {
    opened.rig?.stop();
    finishSession(state);
    return;
  }
  if (opened.error !== null || opened.rig === null) {
    failSession(state, opened.error ?? 'Microphone access is blocked.');
    return;
  }
  state.rig = opened.rig;
  onPhase('listening');
  launchRound(state);
}

export function startLocalSpeech(
  lang: string,
  callbacks: SpeechSessionCallbacks,
  onPhase: (phase: Exclude<DictationPhase, 'idle'>) => void,
): SpeechSession {
  const ctor = speechConstructor();
  if (ctor === null) {
    callbacks.onError('On-device dictation is not available in this browser.');
    callbacks.onEnd();
    return { stop: () => undefined, abort: () => undefined };
  }
  const state: SessionState = {
    ctor,
    lang,
    callbacks,
    closed: false,
    ended: false,
    active: null,
    rig: null,
    restartTimer: null,
    committed: '',
    roundFinal: '',
    roundInterim: '',
    emptyRestarts: 0,
  };
  onPhase('preparing');
  const installTask = ensureInstalled(ctor, lang, onPhase, () => state.closed);
  beginSession(state, installTask, onPhase).catch(() => {
    if (!state.closed) failSession(state, 'On-device speech recognition could not start.');
  });
  return {
    stop: () => { haltSession(state, 'stop'); },
    abort: () => { haltSession(state, 'abort'); },
  };
}
