import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { fetchSharedChat, type ChatAccess, type ChatGuest, type GuestInput, type SharedChat } from '@metro-labs/client/api/chats';
import { AuthError, NotFoundError } from '@metro-labs/client/api/client';
import { location } from '@metro-labs/client/platform';
import { activeAccount } from '@metro-labs/client/auth/account';
import { sharedChatHash } from '@metro-labs/client/route';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import type { ChatGate } from './chat-queries.js';
import { sharedChatKey } from './queries.js';

const POLL_MS = 15_000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const GUESTS_MAX = 20;

export type SharedRead = SharedChat | 'member';

async function read(id: string, signedIn: boolean, known: SharedChat | undefined): Promise<SharedRead> {
  if (!signedIn) return fetchSharedChat(id, false, known);
  try {
    return await fetchSharedChat(id, true, known);
  } catch (err) {
    if (!(err instanceof AuthError)) throw err;
    return fetchSharedChat(id, false);
  }
}

export function useSharedChatQuery(id: string, signedIn: boolean): UseQueryResult<SharedRead> {
  const client = useQueryClient();
  const key = sharedChatKey(id, signedIn ? (activeAccount()?.user.id ?? null) : null);
  return useQuery({
    queryKey: key,
    queryFn: () => {
      const known = client.getQueryData<SharedRead>(key);
      return read(id, signedIn, known === 'member' ? undefined : known);
    },
    staleTime: 5_000,
    refetchInterval: (query) => (query.state.error === null ? POLL_MS : false),
    retry: (count, err) => !(err instanceof NotFoundError) && count < 2,
  });
}

export function sharedNote(viewer: SharedChat['viewer'], access: ChatAccess): string {
  if (viewer === 'public') return 'This chat is public. Anyone with its link can read it, and nobody can write through it.';
  return access === 'write' ? 'You can read this chat. Its agent cannot take messages here yet.' : 'You can read this chat. You were not given write access.';
}

const GUEST_WRITE_SINCE = '0.1.0-beta.381';

export function guestGate(status: ServerStatus | undefined): ChatGate {
  if (status === undefined) return { kind: 'wait' };
  if (status.state !== 'live') return { kind: 'closed', why: 'The agent cannot answer right now. Try again later.' };
  return olderThan(status.version, GUEST_WRITE_SINCE) ? { kind: 'closed', why: 'The agent needs an update before a guest can write here. Tell the person who invited you.' } : { kind: 'open' };
}

export const sharedLink = (id: string): string => `${location().origin()}/${sharedChatHash(id)}`;

export const cleanGuestEmail = (typed: string): string | null => {
  const email = typed.trim().toLowerCase();
  return EMAIL.test(email) && email.length <= 254 ? email : null;
};

export const guestInputs = (guests: readonly ChatGuest[]): GuestInput[] => guests.map((guest) => ({ email: guest.email, access: guest.access }));

export function addedGuest(guests: readonly GuestInput[], typed: string): GuestInput[] | string {
  const email = cleanGuestEmail(typed);
  if (email === null) return 'Type a full email address.';
  if (guests.some((guest) => guest.email === email)) return `${email} is already on the list.`;
  if (guests.length >= GUESTS_MAX) return `A chat can have up to ${String(GUESTS_MAX)} guests.`;
  return [...guests, { email, access: 'read' }];
}
