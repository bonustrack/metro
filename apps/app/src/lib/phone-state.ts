import type { Chat } from '@metro-labs/client/api/chats';
import { PHONE_BROWSER_TOOL } from '@metro-labs/core/browser';
import { PHONE_BROWSER_SINCE } from '@metro-labs/client/api/chat-turns';
import type { ServerStatus } from '@metro-labs/client/api/servers';
import { olderThan } from '@metro-labs/client/api/version';
import type { LinkState } from '@metro-labs/client/phone/link';
import type { PhoneView, TabView } from '@metro-labs/client/phone/phone';
import type { Capture } from '@metro-labs/client/phone/shots';
import type { SiteChoice } from '@metro-labs/client/phone/sites';
import type { Conversation } from './chat-conversation.js';
import { replyGoing } from './chat-turn.js';

export type PhoneMood = 'agent' | 'person' | 'waiting' | 'connecting' | 'ended';

const MOOD_WORDS: Record<PhoneMood, string> = {
  agent: 'Ready',
  person: 'You have control',
  waiting: 'Waiting for you',
  connecting: 'Connecting',
  ended: 'Stopped',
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

export type PhoneCall = 'none' | 'made' | 'unmet';

export function phoneCall({ asker, reply }: Pick<Conversation, 'asker' | 'reply'>, me: string | undefined): PhoneCall {
  if (me === undefined || asker !== me || !replyGoing(reply.live)) return 'none';
  const call = reply.live.parts.findLast((part) => part.type === 'tool' && part.name === `mcp__metro__${PHONE_BROWSER_TOOL}`);
  if (call?.type !== 'tool') return 'none';
  return call.ok === true ? 'made' : 'unmet';
}

export function phoneMood({ control, prompt }: Pick<PhoneView, 'control' | 'prompt'>, state: LinkState): PhoneMood {
  if (state === 'ended') return state;
  if (control === 'person') return control;
  if (prompt !== null) return 'waiting';
  return state === 'on' ? 'agent' : 'connecting';
}

export const phoneWords = (mood: PhoneMood, step: string): string => (mood === 'agent' && step !== '' ? step : MOOD_WORDS[mood]);

export const phoneLine = (agent: string, mood: PhoneMood, step: string): string => (mood === 'agent' ? `${agent}: ${phoneWords(mood, step)}` : phoneWords(mood, step));

export const isBlank = ({ url, visit }: Pick<TabView, 'url' | 'visit'>): boolean => url === '' && visit.url === '';

export function addressParts(url: string): { host: string; path: string } {
  const plain = url.replace(/^https?:\/\/(?:www\.)?/i, '');
  const at = plain.search(/[/?#]/);
  if (at < 0) return { host: plain, path: '' };
  const path = plain.slice(at);
  return { host: plain.slice(0, at), path: path === '/' ? '' : path };
}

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
