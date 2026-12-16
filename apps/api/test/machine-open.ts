import type { Access } from '../src/roles/access.ts';

const NONE: ReadonlySet<string> = new Set();

export const OPEN_ACCESS = (): Promise<Access> => Promise.resolve({ admin: true, connectors: NONE, skills: NONE, stores: NONE, machines: NONE, gateway: true });

export const OPEN_GATE = (): Promise<void> => Promise.resolve();
