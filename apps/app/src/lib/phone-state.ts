import type { Chat } from '@metro-labs/client/api/chats';
import { PHONE_BROWSER_SINCE } from '@metro-labs/client/api/chat-turns';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import type { LinkState } from '@metro-labs/client/phone/link';
import type { PhoneView } from '@metro-labs/client/phone/phone';
import type { Capture } from '@metro-labs/client/phone/shots';
import type { SiteChoice } from '@metro-labs/client/phone/sites';

export type PhoneMood = 'agent' | 'person' | 'waiting' | 'connecting' | 'ended';

const MOOD_WORDS: Record<PhoneMood, string> = {
  agent: 'Agent in control',
  person: 'You have control',
  waiting: 'Waiting for you',
  connecting: 'Connecting to the agent',
  ended: 'The phone browser stopped',
};

export const CHOICE_WORDS: Record<SiteChoice, string> = {
  once: 'Allowed until you stop',
  always: 'Always allowed',
  read: 'Read only until you stop',
  deny: 'Not allowed until you stop',
};

export const phoneBrowserAllowed = (status: ServerStatus | undefined): boolean => status?.state === 'live' && !olderThan(status.version, PHONE_BROWSER_SINCE);

export const mayDrivePhone = (chat: Pick<Chat, 'access' | 'guests'>, me: string | undefined, status: ServerStatus | undefined): boolean =>
  me !== undefined && chat.access === 'write' && !chat.guests.some((guest) => guest.id === me) && phoneBrowserAllowed(status);

export function phoneMood({ control, prompt }: Pick<PhoneView, 'control' | 'prompt'>, state: LinkState): PhoneMood {
  if (state === 'ended') return state;
  if (control === 'person') return control;
  if (prompt !== null) return 'waiting';
  return state === 'on' ? 'agent' : 'connecting';
}

export const phoneWords = (mood: PhoneMood, step: string): string => (mood === 'agent' && step !== '' ? step : MOOD_WORDS[mood]);

export function phoneHost({ tabs, active }: Pick<PhoneView, 'tabs' | 'active'>): string {
  const host = tabs.find((tab) => tab.id === active)?.host ?? '';
  return host === '' ? 'Phone browser' : host;
}

export async function seenCapture(take: () => Promise<Capture | null>, full: boolean, show: (full: boolean) => Promise<void>): Promise<Capture | null> {
  const picture = await take();
  if (full || (picture !== null && !picture.blank)) return picture;
  await show(true);
  try {
    return await take();
  } finally {
    await show(false);
  }
}
