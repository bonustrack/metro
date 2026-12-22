import { CHAT_TEXT_MAX } from '@metro-labs/core/chat';

export type SpeechAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable';

export type DictationPhase = 'idle' | 'preparing' | 'downloading' | 'listening';

export const AUTO_SPEECH_LANG = 'auto';

export interface LocalSpeechInfo {
  langs: readonly string[];
  installed: Set<string>;
  preferredCount: number;
  autoDetect: boolean;
}

export interface SpeechProbeResult {
  lang: string;
  status: SpeechAvailability;
}

export interface DictationAnchor {
  text: string;
  start: number;
  end: number;
}

export interface DictationSpan {
  text: string;
  caret: number;
}

export interface SpeechTranscript {
  finalText: string;
  interimText: string;
}

export interface SpeechSessionCallbacks {
  onTranscript: (next: SpeechTranscript) => void;
  onLevels: (levels: readonly number[]) => void;
  onError: (message: string) => void;
  onEnd: () => void;
  onDetectedLang?: (lang: string) => void;
}

export interface SpeechSession {
  stop: () => void;
  abort: () => void;
}

export interface SpeechResultItemLike {
  readonly isFinal?: boolean;
  readonly 0?: { readonly transcript?: string };
}

export const WAVEFORM_BARS = 18;
export const WAVEFORM_FLOOR = 0.14;
export const WAVEFORM_IDLE: readonly number[] = Array.from({ length: WAVEFORM_BARS }, () => WAVEFORM_FLOOR);
export const HOLD_FINISH_MS = 350;

export function shouldFinishHold(heldMs: number, phase: DictationPhase): boolean {
  return phase === 'listening' && heldMs >= HOLD_FINISH_MS;
}

const DEFAULT_REGION: Record<string, string> = {
  ar: 'ar-SA',
  de: 'de-DE',
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
  hi: 'hi-IN',
  id: 'id-ID',
  it: 'it-IT',
  ja: 'ja-JP',
  ko: 'ko-KR',
  nl: 'nl-NL',
  pl: 'pl-PL',
  pt: 'pt-BR',
  ru: 'ru-RU',
  sv: 'sv-SE',
  th: 'th-TH',
  tr: 'tr-TR',
  vi: 'vi-VN',
  zh: 'zh-CN',
};

const CLOSE_PUNCT = /^[.,!?;:)\]}]/u;

let displayNames: Intl.DisplayNames | null | undefined;

function languageDisplay(): Intl.DisplayNames | null {
  if (displayNames !== undefined) return displayNames;
  try {
    displayNames = typeof Intl === 'undefined' || typeof Intl.DisplayNames !== 'function' ? null : new Intl.DisplayNames(['en'], { type: 'language' });
  } catch {
    displayNames = null;
  }
  return displayNames;
}

export function baseLanguage(tag: string): string {
  return tag.trim().replace(/_/gu, '-').split('-')[0]?.toLowerCase() ?? '';
}

export function shortLangLabel(tag: string): string {
  return baseLanguage(tag).toUpperCase();
}

export function langDisplayName(tag: string): string {
  if (tag === AUTO_SPEECH_LANG) return 'Auto';
  const base = baseLanguage(tag);
  if (base === '') return shortLangLabel(tag);
  try {
    const raw = languageDisplay()?.of(base);
    if (raw !== undefined && raw !== '' && raw.toLowerCase() !== base) {
      return `${raw.slice(0, 1).toUpperCase()}${raw.slice(1)}`;
    }
  } catch {
    return shortLangLabel(tag);
  }
  return shortLangLabel(tag);
}

export function langTriggerLabel(lang: string, detectedLang: string | null): string {
  if (lang !== AUTO_SPEECH_LANG) return langDisplayName(lang);
  if (detectedLang === null || detectedLang === '') return 'Auto';
  const name = langDisplayName(detectedLang);
  return name === '' ? 'Auto' : `Auto · ${name}`;
}

function normalizeTag(raw: string): string | null {
  const parts = raw.trim().replace(/_/gu, '-').split('-').filter((part) => part !== '');
  if (parts.length === 0) return null;
  const lang = parts[0]?.toLowerCase() ?? '';
  if (!/^[a-z]{2,3}$/u.test(lang)) return null;
  const rest = parts.slice(1).map((part) => {
    if (part.length === 2) return part.toUpperCase();
    if (part.length === 4) return `${part.slice(0, 1).toUpperCase()}${part.slice(1).toLowerCase()}`;
    return part;
  });
  return [lang, ...rest].join('-');
}

function pushUnique(list: string[], seen: Set<string>, tag: string | null): void {
  if (tag === null) return;
  const key = tag.toLowerCase();
  if (seen.has(key)) return;
  seen.add(key);
  list.push(tag);
}

export function speechLanguageCandidates(languages: readonly string[], primary?: string): string[] {
  const raw = primary === undefined ? [...languages] : [...languages, primary];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const normalized = normalizeTag(entry);
    if (normalized === null) continue;
    pushUnique(out, seen, normalized);
    const fallback = DEFAULT_REGION[baseLanguage(normalized)];
    if (fallback !== undefined) pushUnique(out, seen, fallback);
  }
  pushUnique(out, seen, 'en-US');
  return out;
}

export function allSpeechLanguageCandidates(languages: readonly string[], primary?: string): string[] {
  const out = speechLanguageCandidates(languages, primary);
  const seen = new Set(out.map((tag) => tag.toLowerCase()));
  for (const tag of Object.values(DEFAULT_REGION)) pushUnique(out, seen, tag);
  return out;
}

function pickBestPerBase(results: readonly SpeechProbeResult[]): SpeechProbeResult[] {
  const best = new Map<string, SpeechProbeResult>();
  for (const entry of results) {
    if (entry.status === 'unavailable') continue;
    const base = baseLanguage(entry.lang);
    if (base === '') continue;
    const prev = best.get(base);
    if (prev === undefined || (prev.status !== 'available' && entry.status === 'available')) {
      best.set(base, entry);
    }
  }
  return Array.from(best.values());
}

export function orderSpeechLanguages(results: readonly SpeechProbeResult[], preferred: readonly string[]): LocalSpeechInfo | null {
  const picked = pickBestPerBase(results);
  if (picked.length === 0) return null;
  const preferredBases = new Set(preferred.map(baseLanguage));
  const primary: string[] = [];
  const installedExtras: string[] = [];
  const downloadableExtras: string[] = [];
  for (const entry of picked) {
    if (preferredBases.has(baseLanguage(entry.lang))) primary.push(entry.lang);
    else if (entry.status === 'available') installedExtras.push(entry.lang);
    else downloadableExtras.push(entry.lang);
  }
  const byName = (left: string, right: string): number => langDisplayName(left).localeCompare(langDisplayName(right));
  installedExtras.sort(byName);
  downloadableExtras.sort(byName);
  const top = [...primary, ...installedExtras];
  const installed = new Set(picked.filter((entry) => entry.status === 'available').map((entry) => entry.lang));
  return { langs: [...top, ...downloadableExtras], installed, preferredCount: top.length, autoDetect: false };
}

function rankNativeLocale(tag: string, installed: Set<string>, preferredRank: Map<string, number>): number {
  const lower = tag.toLowerCase();
  const pref = preferredRank.get(lower);
  const isInstalled = installed.has(lower);
  if (pref !== undefined) return (isInstalled ? 0 : 1000) + pref;
  const isDefault = DEFAULT_REGION[baseLanguage(tag)]?.toLowerCase() === lower;
  if (isInstalled) return isDefault ? 2000 : 2100;
  return isDefault ? 3000 : 3100;
}

export function nativeSpeechInfo(
  locales: readonly string[],
  installedLocales: readonly string[],
  preferred: readonly string[],
  supportsAutoSwitch = false,
): LocalSpeechInfo | null {
  const installed = new Set<string>();
  for (const raw of installedLocales) {
    const norm = normalizeTag(raw);
    if (norm !== null) installed.add(norm.toLowerCase());
  }
  const preferredRank = new Map<string, number>();
  preferred.forEach((tag, index) => {
    const key = tag.toLowerCase();
    if (!preferredRank.has(key)) preferredRank.set(key, index);
  });
  const normalized: { lang: string; rank: number; status: SpeechAvailability }[] = [];
  const seen = new Set<string>();
  for (const raw of locales) {
    const lang = normalizeTag(raw);
    if (lang === null) continue;
    const key = lang.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push({
      lang,
      rank: rankNativeLocale(lang, installed, preferredRank),
      status: installed.has(key) ? 'available' : 'downloadable',
    });
  }
  normalized.sort((left, right) => left.rank - right.rank || left.lang.localeCompare(right.lang));
  const info = orderSpeechLanguages(normalized, preferred);
  if (info === null) return null;
  return { ...info, autoDetect: supportsAutoSwitch && info.installed.size >= 2 };
}

export function autoSwitchLanguages(info: LocalSpeechInfo | null): string[] {
  if (info === null || !info.autoDetect) return [];
  return info.langs.filter((tag) => info.installed.has(tag));
}

export function joinSpeech(first: string, second: string): string {
  const left = first.trim();
  const right = second.trim();
  if (left === '') return right;
  if (right === '') return left;
  return CLOSE_PUNCT.test(right) ? `${left}${right}` : `${left} ${right}`;
}

export function composeDictation(anchor: DictationAnchor, spoken: string, max = CHAT_TEXT_MAX): DictationSpan {
  const start = Math.max(0, Math.min(anchor.start, anchor.text.length));
  const end = Math.max(start, Math.min(anchor.end, anchor.text.length));
  const trimmed = spoken.trim();
  if (trimmed === '') return { text: anchor.text, caret: end };
  const before = anchor.text.slice(0, start);
  const after = anchor.text.slice(end);
  const lead = before !== '' && !/\s$/u.test(before) && !CLOSE_PUNCT.test(trimmed) ? ' ' : '';
  const trail = after !== '' && !/^\s/u.test(after) && !CLOSE_PUNCT.test(after) ? ' ' : '';
  const budget = Math.max(0, max - before.length - lead.length - trail.length - after.length);
  const fitted = trimmed.slice(0, budget);
  if (fitted === '') return { text: anchor.text, caret: end };
  const caret = before.length + lead.length + fitted.length;
  return { text: `${before}${lead}${fitted}${trail}${after}`, caret };
}

export function extractSpeechTranscript(results: ArrayLike<SpeechResultItemLike>): SpeechTranscript {
  let finalText = '';
  let interimText = '';
  for (const item of Array.from(results)) {
    const part = item[0]?.transcript?.trim() ?? '';
    if (part === '') continue;
    if (item.isFinal === true) finalText = joinSpeech(finalText, part);
    else interimText = joinSpeech(interimText, part);
  }
  return { finalText, interimText };
}

function clampLevel(value: number): number {
  return Math.max(WAVEFORM_FLOOR, Math.min(1, value));
}

function sliceRms(samples: ArrayLike<number>, from: number, to: number): number {
  let sum = 0;
  const count = Math.max(1, to - from);
  for (let i = from; i < to; i += 1) {
    const centered = ((samples[i] ?? 128) - 128) / 128;
    sum += centered * centered;
  }
  return Math.sqrt(sum / count);
}

export function sampleWaveformLevels(samples: ArrayLike<number>, barCount = WAVEFORM_BARS): number[] {
  if (samples.length === 0) return Array.from({ length: barCount }, () => WAVEFORM_FLOOR);
  const step = Math.max(1, Math.floor(samples.length / barCount));
  const levels: number[] = [];
  for (let i = 0; i < barCount; i += 1) {
    const from = Math.min(samples.length - 1, i * step);
    const to = i === barCount - 1 ? samples.length : Math.min(samples.length, from + step);
    const rms = sliceRms(samples, from, to);
    const shaped = Math.pow(Math.min(1, rms * 3.8), 0.72);
    const envelope = 0.72 + 0.28 * Math.sin((Math.PI * (i + 0.5)) / barCount);
    levels.push(clampLevel(WAVEFORM_FLOOR + shaped * envelope * (1 - WAVEFORM_FLOOR)));
  }
  return levels;
}

export function smoothLevels(previous: readonly number[], target: readonly number[]): number[] {
  return target.map((next, index) => {
    const prev = previous[index] ?? WAVEFORM_FLOOR;
    const rate = next > prev ? 0.62 : 0.28;
    return clampLevel(prev + (next - prev) * rate);
  });
}

export function fallbackWaveformLevels(tick: number, barCount = WAVEFORM_BARS): number[] {
  const levels: number[] = [];
  for (let i = 0; i < barCount; i += 1) {
    const wave = 0.5 + 0.5 * Math.sin(tick * 0.22 + i * 0.65);
    const envelope = 0.55 + 0.45 * Math.sin((Math.PI * (i + 0.5)) / barCount);
    levels.push(clampLevel(WAVEFORM_FLOOR + wave * envelope * 0.42));
  }
  return levels;
}

export function shiftWaveformLevel(previous: readonly number[], volume: number, barCount = WAVEFORM_BARS): number[] {
  const energy = Math.max(0, Math.min(1, volume / 10));
  const shaped = Math.pow(energy, 0.72);
  const nextBar = clampLevel(WAVEFORM_FLOOR + shaped * (1 - WAVEFORM_FLOOR));
  const base = previous.length === barCount ? previous : Array.from({ length: barCount }, () => WAVEFORM_FLOOR);
  return [...base.slice(1), nextBar];
}

export function formatElapsed(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = String(safe % 60).padStart(2, '0');
  return `${String(mins)}:${secs}`;
}

const SPEECH_ERRORS: Record<string, string | null> = {
  aborted: null,
  'no-speech': null,
  'speech-timeout': null,
  'not-allowed': 'Microphone access is blocked. Allow microphone permission to dictate.',
  'audio-capture': 'No microphone was found for dictation.',
  'service-not-allowed': 'On-device speech model is not installed for this language.',
  'language-not-supported': 'On-device dictation is not available for this language.',
  interrupted: 'Dictation was interrupted by another audio session.',
  busy: 'Speech recognition is busy. Try again.',
  network: 'On-device speech recognition could not start.',
};

export function speechErrorMessage(code: string): string | null {
  return Object.hasOwn(SPEECH_ERRORS, code) ? (SPEECH_ERRORS[code] ?? null) : 'Dictation stopped unexpectedly.';
}
