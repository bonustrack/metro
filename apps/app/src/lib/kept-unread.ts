import { createStore } from './store.js';

const kept = createStore<string | null>(() => null);

export const keepUnread = (id: string): void => { kept.set(id); };

export const releaseUnread = (id: string): void => { if (kept.get() === id) kept.set(null); };

export const keptUnread = (id: string): boolean => kept.get() === id;

export const useKeptUnread = kept.use;
