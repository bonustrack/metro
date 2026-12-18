import { createStore } from './store.js';

const open = createStore(() => false);

export const openJump = (): void => { open.set(true); };

export const closeJump = (): void => { open.set(false); };

export const toggleJump = (): void => { open.set(!open.get()); };

export const useJumpOpen = open.use;
