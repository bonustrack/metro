import { useSyncExternalStore } from 'react';
import type { ChatFile } from '@metro-labs/core/chat';
import type { FileSource } from '../components/discussions/chat-file-read.js';

export interface AudioTrack {
  file: ChatFile;
  settled: boolean;
  source: FileSource;
  back: string;
}

export interface AudioProgress {
  playing: boolean;
  position: number;
  duration: number;
}

const RATES = [1, 1.25, 1.5, 2, 0.75] as const;

export interface AudioState extends AudioProgress {
  track: AudioTrack;
  loading: boolean;
  problem: string | null;
  rate: (typeof RATES)[number];
}

export interface AudioControls {
  toggle: () => void;
  seek?: (seconds: number) => void;
  setRate?: (rate: number) => void;
}

const cards = new Map<string, number>();
const watchers = new Set<() => void>();
let state: AudioState | null = null;
let controls: AudioControls | null = null;

function put(next: AudioState | null): void {
  if (next === null) controls = null;
  state = next;
  for (const watcher of watchers) watcher();
}

const watch = (watcher: () => void): (() => void) => {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
};

const none = (): null => null;

export const audioNow = (): AudioState | null => state;

const trackNow = (): AudioTrack | null => state?.track ?? null;

export const useAudio = (): AudioState | null => useSyncExternalStore(watch, audioNow, none);

export const useAudioTrack = (): AudioTrack | null => useSyncExternalStore(watch, trackNow, none);

export function useAudioOf(id: string): AudioState | null {
  const read = (): AudioState | null => (state?.track.file.id === id ? state : null);
  return useSyncExternalStore(watch, read, none);
}

export function openAudio(track: AudioTrack): void {
  controls = null;
  put({ track, loading: true, problem: null, playing: false, position: 0, duration: 0, rate: RATES[0] });
}

export function closeAudio(): void {
  if (state !== null) put(null);
}

export function setAudioControls(next: AudioControls): void {
  controls = next;
}

export function audioLoading(problem: string | null): void {
  if (state !== null) put({ ...state, loading: problem === null, problem });
}

export function audioProgress(next: AudioProgress): void {
  if (state !== null) put({ ...state, ...next, loading: false, problem: null });
}

export function toggleAudio(): void {
  controls?.toggle();
}

export function cycleAudioRate(): void {
  if (state === null || state.loading || state.problem !== null || !controls?.setRate) return;
  const rate = RATES[RATES.indexOf(state.rate) + 1] ?? RATES[0];
  controls.setRate(rate);
  put({ ...state, rate });
}

export function seekAudio(fraction: number): void {
  if (state === null || state.duration <= 0 || !controls?.seek || !Number.isFinite(fraction)) return;
  const position = Math.round(Math.max(0, Math.min(1, fraction)) * state.duration);
  controls.seek(position / 1000);
  put({ ...state, position });
}

export function pauseAudio(): void {
  if (state?.playing === true) toggleAudio();
}

export function showAudioCard(id: string): () => void {
  cards.set(id, (cards.get(id) ?? 0) + 1);
  return () => {
    const left = (cards.get(id) ?? 1) - 1;
    if (left > 0) {
      cards.set(id, left);
      return;
    }
    cards.delete(id);
    if (state?.track.file.id !== id) return;
    if (state.track.source.leaves === true || state.problem !== null) closeAudio();
  };
}
