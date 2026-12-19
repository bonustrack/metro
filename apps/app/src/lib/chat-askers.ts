import type { ChatPerson } from '@metro-labs/client/api/chats';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';

const CHAT_ASKERS_SINCE = '0.1.0-beta.359';

export const GUEST_ANSWERS = 'Only a member of the organization can answer this.';

const READER_ANSWERS = 'You can read this chat. Only people who write in it answer.';

const anyoneAnswers = (asker: string | null, me: string | null, guests: readonly string[]): boolean => asker === null || asker === me || guests.includes(asker);

export function onlyAnswerer(asker: string | null, me: string | null, people: readonly ChatPerson[], status: ServerStatus | undefined, guests: readonly string[] = []): string | null | undefined {
  if (anyoneAnswers(asker, me, guests)) return null;
  if (status === undefined) return undefined;
  if (olderThan(status.version, CHAT_ASKERS_SINCE)) return null;
  const person = people.find((one) => one.id === asker);
  return `Only ${person?.name ?? person?.email ?? 'the person who asked'} can answer this.`;
}

interface Asked {
  reads: boolean;
  asker: string | null;
  status: ServerStatus | undefined;
}

export const replyAnswerer = (talk: Asked, me: string | null, people: readonly ChatPerson[], guests: readonly string[] = []): string | null | undefined =>
  talk.reads ? READER_ANSWERS : onlyAnswerer(talk.asker, me, people, talk.status, guests);

export const postAnswerer = (talk: Pick<Asked, 'reads'>): string | null => (talk.reads ? READER_ANSWERS : null);
