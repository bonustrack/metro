import { useSyncExternalStore } from 'react';
import type { VideoSize } from '@stage-labs/kit/react-native/video';
import type { ChatFile } from '@metro-labs/core/chat';
import { pauseAudio } from './audio-stage.js';
import type { Held } from './chat-file-view.js';

export interface ChatVideoProps {
  file: ChatFile;
  held: Held;
  uri: string;
  ratio: number | null;
  shown: boolean;
  onVideoSize: (size: VideoSize) => void;
}

export interface StagedInput {
  file: ChatFile;
  held: Held;
  ratio: number | null;
  back: string;
  onVideoSize: (size: VideoSize) => void;
}

export interface Staged extends StagedInput {
  node: HTMLElement;
  floating: boolean;
}

const EMPTY: Staged[] = [];
const staged = new Map<string, Staged>();
const slots = new Map<string, HTMLElement>();
const watchers = new Set<() => void>();
let floatSlot: HTMLElement | null = null;
let shown: Staged[] = EMPTY;

function changed(): void {
  shown = [...staged.values()];
  for (const watcher of watchers) watcher();
}

const watch = (watcher: () => void): (() => void) => {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
};

export const stagedVideos = (): Staged[] => shown;

export const useStaged = (): Staged[] => useSyncExternalStore(watch, stagedVideos, () => EMPTY);

const same = (a: StagedInput, b: StagedInput): boolean =>
  a.file.id === b.file.id && a.file.name === b.file.name && a.held === b.held && a.ratio === b.ratio && a.back === b.back && a.onVideoSize === b.onVideoSize;

function drop(id: string): boolean {
  const now = staged.get(id);
  if (now === undefined) return false;
  staged.delete(id);
  now.node.remove();
  return true;
}

function dropFloating(except: string | null): boolean {
  let dropped = false;
  for (const video of [...staged.values()]) if (video.floating && video.file.id !== except) dropped = drop(video.file.id) || dropped;
  return dropped;
}

export function stageVideo(input: StagedInput): void {
  const id = input.file.id;
  const now = staged.get(id);
  if (now !== undefined && same(now, input)) return;
  const node = now?.node ?? document.createElement('div');
  staged.set(id, { ...input, node, floating: now?.floating ?? false });
  if (now === undefined) slots.get(id)?.appendChild(node);
  changed();
}

export function placeVideo(id: string, slot: HTMLElement): void {
  slots.set(id, slot);
  const now = staged.get(id);
  if (now === undefined) return;
  slot.appendChild(now.node);
  if (!now.floating) return;
  staged.set(id, { ...now, floating: false });
  changed();
}

function playing(node: HTMLElement): boolean {
  const video = node.querySelector('video');
  return video !== null && !video.paused && !video.ended;
}

export function leaveVideo(id: string, slot: HTMLElement): void {
  if (slots.get(id) !== slot) return;
  slots.delete(id);
  const now = staged.get(id);
  if (now === undefined) return;
  if (floatSlot === null || !playing(now.node)) drop(id);
  else {
    dropFloating(id);
    floatSlot.appendChild(now.node);
    staged.set(id, { ...now, floating: true });
  }
  changed();
}

export function setFloatSlot(slot: HTMLElement | null): void {
  floatSlot = slot;
}

export function closeFloating(): void {
  if (dropFloating(null)) changed();
}

export function videoStarted(id: string): void {
  pauseAudio();
  if (dropFloating(id)) changed();
}

export function videoEnded(id: string): void {
  if (staged.get(id)?.floating === true && drop(id)) changed();
}

export function clearStage(): void {
  const had = staged.size > 0;
  for (const id of [...staged.keys()]) drop(id);
  slots.clear();
  if (had) changed();
}
