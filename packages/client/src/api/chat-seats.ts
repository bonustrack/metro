import { isRecord, kept } from '../read.js';

export type ChatAccess = 'read' | 'write';

export interface ChatGuest {
  id: string;
  email: string;
  access: ChatAccess;
}

export interface ChatRoleSeat {
  id: string;
  name: string;
  access: ChatAccess;
}

export const accessOf = (value: unknown): ChatAccess => (value === 'read' ? 'read' : 'write');

const toGuest = (value: unknown): ChatGuest | null =>
  isRecord(value) && typeof value.id === 'string' && typeof value.email === 'string' ? { id: value.id, email: value.email, access: accessOf(value.access) } : null;

const toRoleSeat = (value: unknown): ChatRoleSeat | null =>
  isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string' ? { id: value.id, name: value.name, access: accessOf(value.access) } : null;

export const roleSeatsOf = (value: unknown): ChatRoleSeat[] => kept(value, toRoleSeat);

export const guestsOf = (value: unknown): ChatGuest[] => kept(value, toGuest);
