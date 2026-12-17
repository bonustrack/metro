import type { Selection } from '@metro-labs/client/selection';

export const SWIPE_START = 10;
export const SWIPE_UP_DOWN = 14;
const PART = 0.2;
const FAST = 450;

export const swipeLeaves = (moved: number, speed: number, width: number): boolean => moved > SWIPE_START && (moved > width * PART || speed > FAST);

export function workerBack(chat: string, worker: string): Selection {
  const up = worker.split('/').slice(0, -1).join('/');
  return up === '' ? { kind: 'chat', id: chat } : { kind: 'chat', id: chat, worker: up };
}
