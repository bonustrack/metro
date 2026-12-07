import { agentNotes, type NoteCalls } from '@metro-labs/client/api/agent-memory';
import { storeNotes } from '@metro-labs/client/api/memory-stores';
import type { Selection } from '@metro-labs/client/selection';
import { movedTarget } from './agent-memory.js';

export type MemoryPlace = { kind: 'agent'; agent: string; project: string } | { kind: 'store'; store: string; name: string };

export const agentPlace = (agent: string, project: string): MemoryPlace => ({ kind: 'agent', agent, project });

export const storePlace = (store: string, name: string): MemoryPlace => ({ kind: 'store', store, name });

export const isShared = (place: MemoryPlace): boolean => place.kind === 'store';

export const placeCalls = (place: MemoryPlace): NoteCalls => (place.kind === 'agent' ? agentNotes(place.agent) : storeNotes(place.store));

export const placeKey = (place: MemoryPlace): string[] => (place.kind === 'agent' ? [place.agent] : ['store', place.store]);

export const storeTarget = (store: string, path: string): Selection => ({ kind: 'org-memory-store', id: store, file: path === '' ? null : path });

export const placeTarget = (place: MemoryPlace, path: string): Selection => (place.kind === 'agent' ? movedTarget(place.project, path) : storeTarget(place.store, path));

export interface PlaceWords {
  gone: string;
  member: string;
  conflict: string;
  versions: string;
  leaves: string;
}

const AGENT_WORDS: PlaceWords = {
  gone: 'The agent moved it, or it was never there.',
  member: 'Only an admin of the organization can change notes. You can read them and their versions.',
  conflict: 'The agent or another admin changed this note while you were editing it. Reload to see their version: your changes here are dropped.',
  versions: 'Every change keeps the version before. The oldest ones go once this agent keeps 24 MB of them. Open one to read it.',
  leaves: "leaves the agent's memory",
};

const STORE_WORDS: PlaceWords = {
  gone: 'An agent or an admin moved it, or it was never there.',
  member: 'Only an admin of the organization can change these notes here. You can read them and their versions.',
  conflict: 'An agent or another admin changed this note while you were editing it. Reload to see their version: your changes here are dropped.',
  versions: 'Every change keeps the version before. The oldest ones go once this shared memory keeps 24 MB of them. Open one to read it.',
  leaves: 'leaves this shared memory, for every agent that has it',
};

export const placeWords = (place: MemoryPlace): PlaceWords => (place.kind === 'agent' ? AGENT_WORDS : STORE_WORDS);
