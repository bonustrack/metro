import { filled, isRecord } from '../read.js';

export interface SenderCard {
  id: string;
  name?: string;
  handle?: string;
  avatar?: string;
}

export function senderCardsOf(body: unknown): SenderCard[] {
  if (!isRecord(body) || !Array.isArray(body.senders)) return [];
  return body.senders.flatMap((raw): SenderCard[] => {
    if (!isRecord(raw) || typeof raw.id !== 'string') return [];
    const name = filled(raw.name);
    const handle = filled(raw.handle);
    const avatar = filled(raw.avatar);
    return [{ id: raw.id, ...(name === null ? {} : { name }), ...(handle === null ? {} : { handle }), ...(avatar !== null && (avatar.startsWith('https://') || avatar.startsWith('data:image/')) ? { avatar } : {}) }];
  });
}
