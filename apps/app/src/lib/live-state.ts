import { createStore } from './store.js';

export const SAFETY_POLL_MS = 60_000;

const live = createStore(() => false);

export const setLive = live.set;

export const useLive = live.use;

export const useLivePoll = (every: number): number => (useLive() ? Math.max(every, SAFETY_POLL_MS) : every);
