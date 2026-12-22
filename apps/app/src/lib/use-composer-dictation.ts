import { type RefObject, useEffect, useRef, useState } from 'react';
import type { TextInput } from 'react-native';
import { readItem, writeItem } from '@metro-labs/client/platform';
import {
  AUTO_SPEECH_LANG,
  composeDictation,
  joinSpeech,
  shouldFinishHold,
  WAVEFORM_IDLE,
  type DictationAnchor,
  type DictationPhase,
  type LocalSpeechInfo,
  type SpeechSession,
} from './chat-dictation.js';
import { cachedLocalSpeech, detectLocalSpeech, startLocalSpeech } from './chat-speech.js';

const LANG_KEY = 'metro.dictation.lang';
let rememberedLang: string | null = null;

interface Selection {
  start: number;
  end: number;
}

interface UseDictationArgs {
  text: string;
  setText: (next: string) => void;
  disabled: boolean;
  input: RefObject<TextInput | null>;
}

export interface ComposerDictationState {
  available: boolean;
  phase: DictationPhase;
  active: boolean;
  holding: boolean;
  lang: string;
  langs: readonly string[];
  preferredCount: number;
  autoDetect: boolean;
  detectedLang: string | null;
  levels: readonly number[];
  elapsed: number;
  error: string | null;
  selection: Selection | undefined;
  onSelection: (range: Selection) => void;
  onUserEdit: () => void;
  start: () => void;
  pressIn: () => void;
  pressOut: () => void;
  finish: () => void;
  discard: () => void;
  selectLang: (nextLang: string) => void;
  commitForSend: () => string;
}

interface DictationRefs {
  session: SpeechSession | null;
  origin: DictationAnchor;
  anchor: DictationAnchor;
  caret: Selection | null;
  lastCaret: number;
  phase: DictationPhase;
  holding: boolean;
  holdStart: number;
  text: string;
  setText: (next: string) => void;
}

function savedLang(): string | null {
  return rememberedLang ?? readItem(LANG_KEY);
}

function isSelectableLang(info: LocalSpeechInfo, target: string | null): target is string {
  if (target === null) return false;
  if (target === AUTO_SPEECH_LANG) return info.autoDetect;
  return info.langs.includes(target);
}

function resolveLang(info: LocalSpeechInfo | null, current: string | null): string {
  if (info === null) return '';
  if (isSelectableLang(info, current)) return current;
  const saved = savedLang();
  if (isSelectableLang(info, saved)) return saved;
  return info.autoDetect ? AUTO_SPEECH_LANG : (info.langs[0] ?? '');
}

function useElapsedTimer(running: boolean): number {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!running) {
      setElapsed(0);
      return undefined;
    }
    const startedAt = Date.now();
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => { clearInterval(timer); };
  }, [running]);
  return elapsed;
}

interface Setters {
  setPhase: (phase: DictationPhase) => void;
  setHolding: (holding: boolean) => void;
  setLevels: (levels: readonly number[]) => void;
  setError: (error: string | null) => void;
  setDetectedLang: (lang: string | null) => void;
  setPlaced: (selection: Selection | undefined) => void;
  syncInfo: () => void;
}

function stopActive(refs: DictationRefs, mode: 'stop' | 'abort', setters: Setters): void {
  const activeSession = refs.session;
  refs.session = null;
  refs.holding = false;
  refs.phase = 'idle';
  if (activeSession !== null) {
    if (mode === 'abort') activeSession.abort();
    else activeSession.stop();
  }
  setters.setHolding(false);
  setters.setPhase('idle');
  setters.setLevels(WAVEFORM_IDLE);
  setters.setDetectedLang(null);
}

function launchSession(refs: DictationRefs, targetLang: string, anchor: DictationAnchor, setters: Setters, keepBar = false): void {
  refs.anchor = anchor;
  refs.lastCaret = anchor.end;
  setters.setError(null);
  setters.setLevels(WAVEFORM_IDLE);
  setters.setDetectedLang(null);
  const onPhase = (nextPhase: Exclude<DictationPhase, 'idle'>): void => {
    refs.phase = nextPhase;
    if (nextPhase === 'listening') setters.syncInfo();
    if (keepBar && nextPhase === 'preparing') return;
    setters.setPhase(nextPhase);
  };
  const session = startLocalSpeech(
    targetLang,
    {
      onTranscript: (transcript) => {
        const spoken = joinSpeech(transcript.finalText, transcript.interimText);
        const next = composeDictation(refs.anchor, spoken);
        refs.lastCaret = next.caret;
        refs.text = next.text;
        refs.setText(next.text);
      },
      onLevels: setters.setLevels,
      onDetectedLang: setters.setDetectedLang,
      onError: setters.setError,
      onEnd: () => {
        if (refs.session !== session) return;
        refs.session = null;
        refs.holding = false;
        refs.phase = 'idle';
        setters.setHolding(false);
        setters.setPhase('idle');
        setters.setLevels(WAVEFORM_IDLE);
        setters.setDetectedLang(null);
        setters.syncInfo();
      },
    },
    onPhase,
  );
  refs.session = session;
}

function useWindowRelease(holding: boolean, onRelease: RefObject<() => void>): void {
  useEffect(() => {
    if (!holding || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const handle = (): void => { onRelease.current(); };
    window.addEventListener('pointerup', handle, { once: true });
    window.addEventListener('pointercancel', handle, { once: true });
    return () => {
      window.removeEventListener('pointerup', handle);
      window.removeEventListener('pointercancel', handle);
    };
  }, [holding, onRelease]);
}

function initialRefs(text: string, setText: (next: string) => void): DictationRefs {
  return {
    session: null,
    origin: { text: '', start: 0, end: 0 },
    anchor: { text: '', start: 0, end: 0 },
    caret: null,
    lastCaret: 0,
    phase: 'idle',
    holding: false,
    holdStart: 0,
    text,
    setText,
  };
}

function finishDictation(refs: DictationRefs, setters: Setters, input: RefObject<TextInput | null>): void {
  stopActive(refs, 'stop', setters);
  const caret = Math.min(refs.lastCaret, refs.text.length);
  setters.setPlaced({ start: caret, end: caret });
  input.current?.focus();
}

function discardDictation(refs: DictationRefs, setters: Setters, input: RefObject<TextInput | null>): void {
  stopActive(refs, 'abort', setters);
  const original = refs.origin.text;
  refs.text = original;
  refs.setText(original);
  setters.setError(null);
  setters.setPlaced({ start: refs.origin.end, end: refs.origin.end });
  input.current?.focus();
}

function switchSessionLang(refs: DictationRefs, nextLang: string, setters: Setters): void {
  const previous = refs.session;
  refs.session = null;
  previous?.stop();
  const currentText = refs.text;
  const at = Math.min(refs.lastCaret, currentText.length);
  launchSession(refs, nextLang, { text: currentText, start: at, end: at }, setters, true);
}

function startDictation(refs: DictationRefs, lang: string, setters: Setters): void {
  const currentText = refs.text;
  const sel = refs.caret ?? { start: currentText.length, end: currentText.length };
  const anchor = { text: currentText, start: sel.start, end: sel.end };
  refs.origin = anchor;
  launchSession(refs, lang, anchor, setters);
}

export function useComposerDictation({ text, setText, disabled, input }: UseDictationArgs): ComposerDictationState {
  const [info, setInfo] = useState<LocalSpeechInfo | null>(() => cachedLocalSpeech());
  const [pickedLang, setPickedLang] = useState<string | null>(() => savedLang());
  const [detectedLang, setDetectedLang] = useState<string | null>(null);
  const [phase, setPhase] = useState<DictationPhase>('idle');
  const [holding, setHolding] = useState(false);
  const [levels, setLevels] = useState<readonly number[]>(WAVEFORM_IDLE);
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<Selection | undefined>(undefined);

  const refs = useRef<DictationRefs>(initialRefs(text, setText));
  refs.current.text = text;
  refs.current.setText = setText;

  const syncInfo = (): void => { setInfo(cachedLocalSpeech()); };
  const setters: Setters = { setPhase, setHolding, setLevels, setError, setDetectedLang, setPlaced, syncInfo };
  const lang = resolveLang(info, pickedLang);
  const elapsed = useElapsedTimer(phase === 'listening');

  useEffect(() => {
    let alive = true;
    detectLocalSpeech().then((found) => { if (alive) setInfo(found); }).catch(() => undefined);
    return () => {
      alive = false;
      refs.current.session?.abort();
      refs.current.session = null;
    };
  }, []);

  const start = (): void => {
    if (disabled || lang === '' || refs.current.phase !== 'idle') return;
    startDictation(refs.current, lang, setters);
  };

  const finish = (): void => { finishDictation(refs.current, setters, input); };
  const discard = (): void => { discardDictation(refs.current, setters, input); };

  const pressIn = (): void => {
    if (disabled || lang === '' || refs.current.phase !== 'idle') return;
    refs.current.holding = true;
    refs.current.holdStart = Date.now();
    setHolding(true);
    start();
  };

  const pressOut = (): void => {
    if (!refs.current.holding) return;
    const heldMs = Date.now() - refs.current.holdStart;
    refs.current.holding = false;
    setHolding(false);
    if (shouldFinishHold(heldMs, refs.current.phase)) finish();
  };

  const releaseRef = useRef(pressOut);
  releaseRef.current = pressOut;
  useWindowRelease(holding, releaseRef);

  const selectLang = (nextLang: string): void => {
    if (info === null || !isSelectableLang(info, nextLang) || nextLang === lang) return;
    rememberedLang = nextLang;
    writeItem(LANG_KEY, nextLang);
    setPickedLang(nextLang);
    setDetectedLang(null);
    if (phase !== 'idle') switchSessionLang(refs.current, nextLang, setters);
  };

  const commitForSend = (): string => {
    if (refs.current.session !== null) stopActive(refs.current, 'stop', setters);
    setError(null);
    return refs.current.text;
  };

  const onUserEdit = (): void => {
    if (error !== null) setError(null);
    if (refs.current.session !== null) stopActive(refs.current, 'stop', setters);
  };

  const onSelection = (range: Selection): void => {
    refs.current.caret = range;
    setPlaced(undefined);
  };

  return {
    available: info !== null && info.langs.length > 0,
    phase,
    active: phase === 'listening' || phase === 'downloading',
    holding,
    lang,
    langs: info?.langs ?? [],
    preferredCount: info?.preferredCount ?? 0,
    autoDetect: info?.autoDetect ?? false,
    detectedLang,
    levels,
    elapsed,
    error,
    selection: placed,
    onSelection,
    onUserEdit,
    start,
    pressIn,
    pressOut,
    finish,
    discard,
    selectLang,
    commitForSend,
  };
}
