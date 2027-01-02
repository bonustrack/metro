import type { Selection } from '@metro-labs/client/selection';

export const SWIPE_START = 10;
export const SWIPE_UP_DOWN = 14;
const PART = 0.2;
const FAST = 450;

export const swipeLeaves = (moved: number, speed: number, width: number): boolean => moved > SWIPE_START && (moved > width * PART || speed > FAST);

const projectOf = (selection: Selection): string | null => ('project' in selection ? selection.project : null);

export function drawsUnder(page: Selection, back: Selection): boolean {
  if (back.kind === 'chat-home') return false;
  const project = projectOf(back);
  return project === null || project === projectOf(page);
}

export function workerLevels(worker: string | undefined): string[] {
  const path = worker === undefined ? [] : worker.split('/');
  return path.map((_id, at) => path.slice(0, at + 1).join('/'));
}

export const workerUp = (worker: string): string | undefined => workerLevels(worker).at(-2);

export function workerBack(chat: string, worker: string): Selection {
  const up = workerUp(worker);
  return up === undefined ? { kind: 'chat', id: chat } : { kind: 'chat', id: chat, worker: up };
}
